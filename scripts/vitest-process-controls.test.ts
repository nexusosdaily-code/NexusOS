import { describe, expect, it } from "vitest";
import config, { processControlTestFiles, sourceAuditTestFiles } from "../vitest.config";

describe("deadline-sensitive process test scheduling", () => {
  it("runs both real-process suites once, separately from general CLI work", () => {
    expect(processControlTestFiles).toEqual([
      "scripts/private-revocation-browser-version-process.test.ts",
      "scripts/fast-xml-parser.security.test.ts",
    ]);
    expect(config.test?.projects).toEqual(expect.arrayContaining([
      expect.objectContaining({
        test: expect.objectContaining({
          name: "server",
          exclude: expect.arrayContaining(processControlTestFiles),
        }),
      }),
      expect.objectContaining({
        test: expect.objectContaining({
          name: "process-controls",
          include: processControlTestFiles,
          environment: "node",
          globals: true,
          setupFiles: ["client/src/__tests__/setup.ts"],
          maxWorkers: 1,
          fileParallelism: false,
          sequence: { groupOrder: 1 },
        }),
      }),
    ]));
  });

  it("keeps the bounded four-worker limit and original deadline defaults", () => {
    expect(config.test?.maxWorkers).toBe(4);
    expect(config.test).not.toHaveProperty("testTimeout");
    expect(config.test).not.toHaveProperty("hookTimeout");
    const processProjects = config.test?.projects?.filter(project =>
      typeof project === "object" && project !== null && "test" in project &&
      project.test?.name === "process-controls");
    expect(processProjects).toHaveLength(1);
    const processProject = processProjects?.[0];
    expect(processProject).toHaveProperty("test");
    expect(processProject).not.toHaveProperty("test.testTimeout");
    expect(processProject).not.toHaveProperty("test.hookTimeout");
  });

  it("moves only the three source audits into a separate serial group with unchanged deadlines", () => {
    expect(sourceAuditTestFiles).toEqual([
      "scripts/publish-test-isolation.test.ts",
      "server/browser-session-policy.test.ts",
      "server/monetary-policy.test.ts",
    ]);
    const projects = (config.test?.projects ?? []).flatMap(project =>
      typeof project === "object" && project !== null && "test" in project ? [project.test] : []);
    expect(projects.find(test => test?.name === "server")?.exclude).toEqual(expect.arrayContaining(sourceAuditTestFiles));
    const audits = projects.filter(test => test?.name === "source-audits");
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      include: sourceAuditTestFiles,
      maxWorkers: 1,
      fileParallelism: false,
      sequence: { groupOrder: 2 },
    });
    expect(audits[0]).not.toHaveProperty("testTimeout");
    expect(audits[0]).not.toHaveProperty("hookTimeout");
  });
});
