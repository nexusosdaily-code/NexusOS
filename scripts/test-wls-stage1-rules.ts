// Shared test harness only; no application caller imports this module.
import { prepareBuild } from "../shared/wls-build-launch";
import { executePortableBuild } from "../shared/wls-portable-replay";
import { STRICT_CORE_IMPORT, prepareStrictPortableCoreBuild, validateStrictPortableCoreBuild } from "../shared/wls-strict-core-import";
import type { BuildProfile } from "../shared/wls-build-contract";
import { coreRules, coreRejections, pythonRules, pythonRejections, strictImportRules } from "./wls-stage1-rule-specimens.mjs";
import { exactCoreProgram, exactPythonProgram } from "./wls-stage1-exact-rule-specimens.mjs";

export function runStage1RuleChecks() {
  const passed: string[] = [];
  const assert = (ok: boolean, id: string) => { if (!ok) throw Error(`Stage 1 rule mismatch: ${id}`); };
  const profiles: BuildProfile[] = ["WLS-CORE/1", "WLS-CORE-LAUNCH/2", "WLS-PY/1"];
  for (const profile of profiles) {
    const python = profile === "WLS-PY/1";
    for (const [name, body, output] of python ? pythonRules : coreRules) {
      const id = `${profile}:${name}`;
      const source = python ? body : `${profile}\n${body}`;
      let prepared: ReturnType<typeof prepareBuild>;
      try { prepared = prepareBuild(profile, source); }
      catch (error) { throw Error(`${id}: unexpected preparation rejection: ${(error as Error).message}`); }
      const actual = prepared.run();
      const expected = python ? exactPythonProgram(name) : exactCoreProgram(name, profile);
      assert(prepared.program === expected.program, `${id}: independently specified exact UTF-8 program bytes`);
      assert(actual.cycles === expected.cycles, `${id}: independently specified cycles (expected ${expected.cycles}, actual ${actual.cycles})`);
      assert(JSON.stringify(actual.result.output) === JSON.stringify(output), `${id}: output`);
      assert(JSON.stringify(executePortableBuild(prepared.program, profile)) === JSON.stringify(actual), `${id}: replay and cycles`);
      if (!python) {
        const strict = prepareStrictPortableCoreBuild(profile, source, STRICT_CORE_IMPORT);
        assert(strict.program === prepared.program, `${id}: unchanged symbolic source bytes`);
        assert(JSON.stringify(strict.run()) === JSON.stringify(actual), `${id}: strict execution`);
      }
      passed.push(id);
    }
    for (const [name, body, expectedPhase] of python ? pythonRejections : coreRejections) {
      const id = `${profile}:${name}`;
      let phase = "prepare", rejected = false;
      try {
        const prepared = prepareBuild(profile, python ? body : `${profile}\n${body}`);
        phase = "run";
        prepared.run();
      } catch { rejected = true; }
      assert(rejected && phase === expectedPhase, `${id}: ${expectedPhase} rejection (actual ${phase}, rejected ${rejected})`);
      passed.push(id);
    }
    if (!python) {
      // UTF-8 source budget: below, exactly at and above, including a
      // multibyte input whose JS string length remains below the byte limit.
      const limit = profile === "WLS-CORE-LAUNCH/2" ? 131072 : 65536;
      const head = `${profile}\nprint(1)\n#`;
      for (const size of [limit - 1, limit, limit + 1]) {
        const source = head + "x".repeat(size - new TextEncoder().encode(head).length);
        if (size <= limit) {
          const prepared = prepareBuild(profile, source);
          assert(JSON.stringify(prepared.run()) === '{"cycles":4,"result":{"output":["1"],"returned":null}}', `${profile}:source:${size}`);
        } else {
          let rejected = false;
          try { prepareBuild(profile, source); } catch { rejected = true; }
          assert(rejected, `${profile}:source:${size}:must-reject`);
        }
        passed.push(`${profile}:source:${size}`);
      }
      const wide = head + "é".repeat(Math.floor((limit - new TextEncoder().encode(head).length) / 2) + 1);
      assert(wide.length < limit, `${profile}:multibyte-control`);
      let wideRejected = false;
      try { prepareBuild(profile, wide); } catch { wideRejected = true; }
      assert(wideRejected, `${profile}:multibyte-budget`);
      passed.push(`${profile}:multibyte-budget`);
      for (const rule of strictImportRules(profile)) {
        let admitted = false;
        try { validateStrictPortableCoreBuild(rule.program, profile, STRICT_CORE_IMPORT); admitted = true; } catch { /* expected denials below */ }
        assert(admitted === rule.admitted, `${profile}:strict:${rule.id}`);
        passed.push(`${profile}:strict:${rule.id}`);
      }
      for (const contract of ["", "WLS-CORE-STRICT-IMPORT/0", "WLS-CORE-STRICT-IMPORT/2"]) {
        let rejected = false;
        try { validateStrictPortableCoreBuild("not JSON", profile, contract); } catch { rejected = true; }
        assert(rejected, `${profile}:strict:unknown-contract:${contract}`);
        passed.push(`${profile}:strict:unknown-contract:${contract}`);
      }
      // Retained source and prospective lowering must stay distinct.
      const source = `${profile}\nprint(false and missing)`;
      const old = prepareBuild(profile, source);
      let rejected = false;
      try { executePortableBuild(old.program, profile); } catch { rejected = true; }
      assert(rejected, `${profile}:retained-word-import-denial`);
      const prospective = prepareStrictPortableCoreBuild(profile, source, STRICT_CORE_IMPORT);
      assert(prospective.program !== old.program, `${profile}:explicit-word-lowering`);
      assert(JSON.stringify(executePortableBuild(prospective.program, profile).result.output) === '["false"]', `${profile}:lowered-replay`);
      assert(prepareBuild(profile, source).program === old.program, `${profile}:retained-preparer-unchanged`);
      passed.push(`${profile}:explicit-word-lowering`);
    }
  }
  return { passed };
}
