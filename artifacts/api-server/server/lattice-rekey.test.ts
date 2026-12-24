import { it, expect } from "vitest";
import { latticeKeyEpoch, rekeyLatticePubKeys, LATTICE_EPOCH_KEY } from "./lattice-identity";

type User = { id: string; spectral_nm: number | null; lattice_pub_key: string | null };

function fakePool(users: User[], constants = new Map<string, string>(), lockFree = true) {
  const writes: string[] = [];
  const client = {
    async query(text: string, values: any[] = []) {
      if (text.includes("CREATE TABLE")) return { rows: [] };
      if (text.includes("pg_try_advisory_lock")) return { rows: [{ ok: lockFree }] };
      if (text.includes("pg_advisory_unlock")) return { rows: [] };
      if (text.startsWith("SELECT value FROM system_constants")) {
        const v = constants.get(values[0]); return { rows: v === undefined ? [] : [{ value: v }] };
      }
      if (text.includes("FROM users")) {
        const [after, limit] = values;
        return { rows: users.filter(u => u.spectral_nm !== null && u.id > after).sort((a, b) => a.id < b.id ? -1 : 1).slice(0, limit) };
      }
      if (text.startsWith("UPDATE users")) {
        const u = users.find(x => x.id === values[0] && x.spectral_nm === values[2]);
        if (u) { u.lattice_pub_key = values[1]; writes.push(u.id); }
        return { rows: [] };
      }
      if (text.includes("INSERT INTO system_constants")) { constants.set(values[0], values[1]); return { rows: [] }; }
      throw new Error("unexpected query " + text);
    },
    release() {},
  };
  return { pool: { connect: async () => client }, constants, writes };
}

const derive = (id: string, nm: number) => `pub:${id}:${nm}`;
const SECRET = "rekey-test-secret-0123456789";

it("does nothing without a configured secret", async () => {
  const { pool, writes } = fakePool([{ id: "a", spectral_nm: 500, lattice_pub_key: "old" }]);
  expect(await rekeyLatticePubKeys(pool, null, derive)).toEqual({ status: "unconfigured", checked: 0, replaced: 0 });
  expect(writes).toEqual([]);
});

it("replaces stale stored keys across batches, then records the epoch and stays idempotent", async () => {
  const users: User[] = [
    { id: "a", spectral_nm: 500, lattice_pub_key: "fallback-key" },
    { id: "b", spectral_nm: 600, lattice_pub_key: null },
    { id: "c", spectral_nm: 700, lattice_pub_key: "pub:c:700" },
    { id: "d", spectral_nm: null, lattice_pub_key: "untouched" },
  ];
  const { pool, constants, writes } = fakePool(users);
  expect(await rekeyLatticePubKeys(pool, SECRET, derive, 2)).toEqual({ status: "rekeyed", checked: 3, replaced: 2 });
  expect(users.map(u => u.lattice_pub_key)).toEqual(["pub:a:500", "pub:b:600", "pub:c:700", "untouched"]);
  expect(constants.get(LATTICE_EPOCH_KEY)).toBe(latticeKeyEpoch(SECRET));
  writes.length = 0;
  expect((await rekeyLatticePubKeys(pool, SECRET, derive)).status).toBe("current");
  expect(writes).toEqual([]);
});

it("re-runs when the secret changes, and epochs never contain the secret", async () => {
  const constants = new Map([[LATTICE_EPOCH_KEY, latticeKeyEpoch(SECRET)]]);
  const { pool } = fakePool([{ id: "a", spectral_nm: 500, lattice_pub_key: "pub:a:500" }], constants);
  const other = "another-rekey-secret-9876543210";
  expect((await rekeyLatticePubKeys(pool, other, (id, nm) => `new:${id}:${nm}`)).replaced).toBe(1);
  expect(constants.get(LATTICE_EPOCH_KEY)).toBe(latticeKeyEpoch(other));
  expect(latticeKeyEpoch(other)).not.toContain(other);
  expect(latticeKeyEpoch(other)).not.toBe(latticeKeyEpoch(SECRET));
});

it("does not write the epoch when a batch fails, so the next start retries", async () => {
  const { pool, constants } = fakePool([{ id: "a", spectral_nm: 500, lattice_pub_key: "old" }]);
  await expect(rekeyLatticePubKeys(pool, SECRET, () => { throw new Error("boom"); })).rejects.toThrow("boom");
  expect(constants.has(LATTICE_EPOCH_KEY)).toBe(false);
});

it("skips when another process holds the re-key lock", async () => {
  const { pool, writes } = fakePool([{ id: "a", spectral_nm: 500, lattice_pub_key: "old" }], new Map(), false);
  expect((await rekeyLatticePubKeys(pool, SECRET, derive)).replaced).toBe(0);
  expect(writes).toEqual([]);
});
