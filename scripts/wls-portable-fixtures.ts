import { createHash, generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { prepareBuild } from "../shared/wls-build-launch";
import { FILE_PROOF_DOMAIN, fileBlockBytes, portableCanonical, type FileProofBlock, type PortablePin } from "../shared/wls-portable-proof";
import { PILOT_DIRECTORY, portableKeyId, sealPortableProof } from "../server/wls-portable-issuer";

const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const {privateKey, publicKey} = generateKeyPairSync("ec", {namedCurve: "prime256v1"});
const spki = publicKey.export({format: "der", type: "spki"}).toString("hex");
const keyId = portableKeyId(spki);
if (process.argv[2] === "--pilot") {
  if (process.env.NODE_ENV === "production" || process.env.WNSP_PUBLISH_BUILD === "1") throw new Error("Preview only");
  if (existsSync(PILOT_DIRECTORY)) throw new Error("Pilot directory already exists; leave the existing trust settings unchanged");
  mkdirSync(PILOT_DIRECTORY, {recursive: true, mode: 0o700});
  const pin: PortablePin = {kind: "pilot", spki, notBefore: new Date().toISOString()};
  writeFileSync(join(PILOT_DIRECTORY, "issuer.pk8"), privateKey.export({format: "pem", type: "pkcs8"}), {mode: 0o600, flag: "wx"});
  writeFileSync(join(PILOT_DIRECTORY, "public.json"), portableCanonical({keyId, pin}), {mode: 0o644, flag: "wx"});
  console.log("Disposable Preview signing key and public trust pin created. No production key was created.");
} else if (process.argv[2] === "--samples") {
  const dir = "artifacts/wls-verifier/src/samples";
  mkdirSync(dir, {recursive: true});
  const issuedAt = "2026-01-01T12:01:00.000Z";
  const recordedAt = "2026-01-01T12:00:00.000Z";
  const pin: PortablePin = {kind: "synthetic", spki, notBefore: recordedAt};
  const trusted = {version: 1 as const, keyId, issuedAt};
  const sample = prepareBuild("WLS-PY/1", "def twice(x):\n    return x * 2\nprint(twice(21), 'Ψ', -7 // 3)");
  const run = sample.run();
  const build = sealPortableProof({...trusted, kind: "build",
    claim: {profile: "WLS-PY/1", inputs: [], programDigest: digest(sample.program), resultDigest: digest(JSON.stringify(run.result)),
      cycles: run.cycles, recordedAt}, payload: {program: sample.program}}, privateKey);
  const block = (n: number, previousHash: string): FileProofBlock => {
    const entry = {version: 1 as const, number: 10 + n, receiptId: `00000000-0000-4000-8000-00000000000${n}`,
      commitment: digest(`synthetic blinded commitment ${n}`), previousHash};
    return {...entry, hash: digest(fileBlockBytes({domain: FILE_PROOF_DOMAIN, ...entry}))};
  };
  const first = block(1, "0".repeat(64)), tip = block(2, first.hash);
  const file = sealPortableProof({...trusted, kind: "file",
    claim: {domain: FILE_PROOF_DOMAIN, targetHash: first.hash, checkpointHash: tip.hash, checkpointNumber: tip.number},
    payload: {chain: [first, tip]}}, privateKey);
  writeFileSync(join(dir, "pins.json"), portableCanonical({[keyId]: pin}));
  writeFileSync(join(dir, "build.wlsproof"), build);
  writeFileSync(join(dir, "file.wlsproof"), file);
  console.log("Wrote synthetic signed conformance samples and their public pin; discarded the fixture private key.");
} else throw new Error("Specify --samples or --pilot");
