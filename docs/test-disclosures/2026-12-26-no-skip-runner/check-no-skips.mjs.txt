// Reads the JSON test reports of one audit and fails unless every test that
// exists passed in at least one run and none failed in any run.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const directory = process.argv[2];
const tests = new Map();
const broken = [];
const reports = readdirSync(directory).filter(name => name.endsWith(".json"));
for (const report of reports) {
  for (const file of JSON.parse(readFileSync(join(directory, report), "utf8")).testResults) {
    if (file.status === "failed") broken.push(file.name);
    // Repeated names in one file are counted apart.
    const seen = new Map();
    for (const test of file.assertionResults) {
      const nth = (seen.get(test.fullName) ?? 0) + 1;
      seen.set(test.fullName, nth);
      const key = `${file.name} > ${test.fullName} #${nth}`;
      const record = tests.get(key) ?? { passed: false, failed: false };
      record.passed ||= test.status === "passed";
      record.failed ||= test.status === "failed";
      tests.set(key, record);
    }
  }
}
const failed = [...tests].filter(([, t]) => t.failed).map(([name]) => name);
const neverRan = [...tests].filter(([, t]) => !t.passed && !t.failed).map(([name]) => name);
for (const name of broken) console.log(`FAILED FILE ${name}`);
for (const name of failed) console.log(`FAILED ${name}`);
for (const name of neverRan) console.log(`NEVER RAN ${name}`);
console.log(`${reports.length} reports, ${tests.size} tests, ${failed.length} failed, ${neverRan.length} never ran`);
// Five reports: two split projects, the main run, the browser files and the WebKit pass.
if (reports.length < 5 || !tests.size || broken.length || failed.length || neverRan.length) process.exit(1);
