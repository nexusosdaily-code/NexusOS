import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import type { Pool } from "pg";
import { EXAMPLE, execute, MAX_FILE, PROFILE, RECORD_PREFIX, type Selection } from "./contract";
import { DemoStore } from "./store";
import { validateLocalSignal } from "./server";

export async function storeChecks(pool: Pool) {
  const checks: string[] = [];
  const store = new DemoStore(pool); await store.initialize();
  const selection = (): Selection => ({ id: randomUUID(), recipient: "bob", name: "PRIVATE-synthetic.txt", size: 5,
    digest: createHash("sha256").update("hello").digest("hex") });
  const passed = (name: string) => { checks.push(name); console.log("PASS", name); };
  assert.equal(execute(EXAMPLE, selection()).profile, PROFILE);
  assert.throws(() => execute("emit 1", selection()), /exactly one/);
  assert.throws(() => execute(EXAMPLE + "\nunknown()", selection()));
  assert.throws(() => execute("EXEC javascript()", selection()));
  assert.throws(() => execute(EXAMPLE + "\nsend()", selection()), /binding/);
  assert.throws(() => execute('demo.request_file(operation, "mallory", fileDigest, fileSize)', selection()), /binding/);
  passed("actual compiler/VM, missing and duplicate capability, post-capability failure, unsupported input");
  for (const [actor, change, permission] of [
    ["mallory", {}, true], ["alice", { recipient: "mallory" }, true], ["alice", {}, false],
    ["alice", { size: MAX_FILE + 1 }, true], ["alice", { digest: "bad" }, true],
  ] as const) await assert.rejects(store.admit(actor, EXAMPLE, { ...selection(), ...change }, permission));
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM demo_operations")).rows[0].n, 0);
  passed("admission is fail-closed for authority, recipient, permission, digest and size");
  const selected = selection();
  const admissions = await Promise.all(Array.from({ length: 8 }, () => store.admit("alice", EXAMPLE, selected, true)));
  assert(admissions.every(x => x.id === selected.id));
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM demo_operations")).rows[0].n, 1);
  await assert.rejects(store.admit("alice", EXAMPLE, { ...selected, name: "changed" }, true));
  assert.deepEqual(await store.list("mallory"), []);
  await assert.rejects(store.accept("alice", selected.id));
  await assert.rejects(store.recover("alice", selected.id), /No durable/);
  await assert.rejects(store.verify("bob", selected.id, selected.size, selected.digest));
  passed("concurrent exact operation IDs deduplicate; changed bodies and unauthorised reads/actions reject");
  await store.accept("bob", selected.id);
  await assert.rejects(store.verify("bob", selected.id, 4, selected.digest));
  await assert.rejects(store.verify("bob", selected.id, 5, "0".repeat(64)));
  const verified = await store.verify("bob", selected.id, 5, selected.digest);
  assert.equal(verified.state, "verified"); assert(verified.ackToken);
  await assert.rejects(store.acknowledge("alice", selected.id, verified.ackToken));
  await assert.rejects(store.acknowledge("bob", selected.id, "spoofed"));
  await store.acknowledge("bob", selected.id, verified.ackToken);
  const first = (await store.list("bob"))[0].acknowledgedAt;
  await Promise.all(Array.from({ length: 5 }, () => store.acknowledge("bob", selected.id, verified.ackToken!)));
  assert.equal((await store.list("bob"))[0].acknowledgedAt, first);
  await assert.rejects(store.cancel("bob", selected.id));
  passed("exact integrity binding and explicit receiver ack; spoof rejects, exact replay is idempotent");
  store.fault = "receipt"; await assert.rejects(store.recover("alice", selected.id), /receipt save failure/);
  let fresh = new DemoStore(pool);
  assert.equal((await fresh.list("alice"))[0].state, "acknowledged");
  store.fault = "inclusion"; await assert.rejects(store.recover("bob", selected.id), /inclusion save failure/);
  fresh = new DemoStore(pool);
  const saved = (await fresh.list("bob"))[0]; assert(saved.receiptId); assert.equal(saved.state, "receipted");
  const results = await Promise.all(Array.from({ length: 8 }, () => fresh.recover("alice", selected.id)));
  assert(results.every(x => x.receiptId === saved.receiptId && x.block?.integrity === "checked_test_inclusion"));
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM blockchain_blocks")).rows[0].n, 1);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM demo_signals")).rows[0].n, 0);
  passed("receipt/inclusion failures recover after fresh service construction without transport or duplicate acceptance");
  const publicText = JSON.stringify(await fresh.publicBlocks());
  for (const secret of [selected.id, selected.name, selected.digest, verified.ackToken, "alice", "bob", EXAMPLE])
    assert(!publicText.includes(secret));
  const raw = (await pool.query("SELECT content,transactions,nxt_reward FROM blockchain_blocks")).rows[0];
  assert(raw.content.startsWith(RECORD_PREFIX)); assert(!raw.content.includes("NEXUS_MONETARY")); assert.equal(Number(raw.nxt_reward), 0);
  passed("public blinded record contains no file/participant/ack data and is not a monetary envelope");
  const cancelled = selection(); await fresh.admit("alice", EXAMPLE, cancelled, true); await fresh.cancel("bob", cancelled.id);
  await assert.rejects(fresh.accept("bob", cancelled.id)); await assert.rejects(fresh.recover("alice", cancelled.id));
  await assert.rejects(fresh.signal("alice", cancelled.id, { candidate: "" }));
  passed("cancellation prevents transport, acceptance and fabricated recovery");
  const second = selection(); await fresh.admit("alice", EXAMPLE, second, true); await fresh.accept("bob", second.id);
  const secondVerified = await fresh.verify("bob", second.id, second.size, second.digest);
  await fresh.acknowledge("bob", second.id, secondVerified.ackToken!); await fresh.recover("bob", second.id);
  const blocks = await fresh.publicBlocks(); assert.equal(blocks.length, 2); assert.equal(blocks[0].previousHash, blocks[1].hash);
  await pool.query("UPDATE blockchain_blocks SET transactions='[]' WHERE block_number=0");
  assert((await fresh.publicBlocks()).every(x => x.integrity === "tampered_or_unavailable"));
  const third = selection(); await fresh.admit("alice", EXAMPLE, third, true); await fresh.accept("bob", third.id);
  const v3 = await fresh.verify("bob", third.id, third.size, third.digest); await fresh.acknowledge("bob", third.id, v3.ackToken!);
  await assert.rejects(fresh.recover("alice", third.id), /Previous test linkage/);
  passed("real block-store linkage detects tampering and refuses a new append over invalid history");
  for (const address of ["192.0.2.1", "10.0.0.1", "example.local", "8.8.8.8"])
    assert.throws(() => validateLocalSignal({ candidate: `candidate:1 1 udp 1 ${address} 5000 typ host` }));
  validateLocalSignal({ candidate: "candidate:1 1 udp 1 127.0.0.1 5000 typ host" });
  passed("signalling rejects non-loopback native ICE destinations");
  await pool.query("DROP TABLE demo_signals,demo_operations,blockchain_blocks");
  return checks;
}
