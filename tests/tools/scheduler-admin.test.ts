import { describe, it, expect } from "vitest";
import { buildPlistXml, getPlistPath, getSchedulerStatus } from "../../src/tools/scheduler-admin.js";

describe("buildPlistXml", () => {
  it("contains the correct Label and StartInterval", () => {
    const xml = buildPlistXml({
      nodePath: "/usr/local/bin/node",
      scriptPath: "/Users/foo/linkedin-mcp-server/dist/scheduler-run.js",
      logDir: "/Users/foo/.linkedin-mcp",
      clientId: "cid",
      clientSecret: "csec",
    });
    expect(xml).toContain("<string>com.ayush.linkedin-mcp</string>");
    expect(xml).toContain("<integer>60</integer>");
    expect(xml).toContain("/Users/foo/linkedin-mcp-server/dist/scheduler-run.js");
    expect(xml).toContain("cid");
    expect(xml).toContain("csec");
  });
});

describe("getPlistPath", () => {
  it("returns path under LaunchAgents with correct label", () => {
    expect(getPlistPath()).toMatch(/LaunchAgents\/com\.ayush\.linkedin-mcp\.plist$/);
  });
});

describe("getSchedulerStatus", () => {
  it("returns loaded=false when plist does not exist", () => {
    const status = getSchedulerStatus({ plistPath: "/tmp/does-not-exist-scheduler-admin-test.plist" });
    expect(status.loaded).toBe(false);
  });
});
