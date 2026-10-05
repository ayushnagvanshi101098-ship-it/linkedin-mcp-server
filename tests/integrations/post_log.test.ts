import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { appendToPostLog, updatePostLogMetrics } from "../../src/integrations/post_log.js";

describe("appendToPostLog", () => {
  const tmpPath = path.join(os.tmpdir(), `post_log_test_${Date.now()}.md`);

  beforeEach(() => {
    fs.writeFileSync(
      tmpPath,
      [
        "# Log",
        "",
        "| # | Date | Topic | Type | Framework | Hook Formula | Pillar | Persona | Post ID | Image | Imp | Li | Co | Re | Notes |",
        "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|",
        "| 1 | 2026-04-01 | First | Story | SLAY | Curiosity | Hot Takes | Fellow | urn:li:share:1 | none | 100 | 5 | 1 | 0 | first |",
        "",
      ].join("\n"),
    );
  });

  afterEach(() => {
    if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
  });

  it("appends a new row with the next row number", () => {
    const r = appendToPostLog(
      {
        date: "2026-04-20",
        topic: "Scheduler shipped",
        type: "Builder",
        framework: "MRS",
        hook_formula: "Numbers",
        pillar: "Builder",
        persona: "Fellow Creator",
        post_id: "urn:li:share:42",
      },
      tmpPath,
    );
    expect(r.appended).toBe(true);
    expect(r.rowNumber).toBe(2);

    const content = fs.readFileSync(tmpPath, "utf-8");
    expect(content).toContain("| 2 |");
    expect(content).toContain("Scheduler shipped");
    expect(content).toContain("urn:li:share:42");
  });

  it("returns error when log file doesn't exist", () => {
    const r = appendToPostLog(
      {
        date: "2026-04-20",
        topic: "x",
        post_id: "urn:li:share:x",
      },
      "/tmp/no_such_file_for_test_phase3a.md",
    );
    expect(r.appended).toBe(false);
    expect(r.error).toContain("not found");
  });

  it("escapes pipe characters in cell content", () => {
    const r = appendToPostLog(
      {
        date: "2026-04-20",
        topic: "Topic with | pipe",
        post_id: "urn:li:share:pipe",
      },
      tmpPath,
    );
    expect(r.appended).toBe(true);
    const content = fs.readFileSync(tmpPath, "utf-8");
    expect(content).toContain("Topic with \\| pipe");
  });
});

describe("updatePostLogMetrics", () => {
  const tmpPath = path.join(os.tmpdir(), `post_log_metrics_test_${Date.now()}.md`);

  beforeEach(() => {
    fs.writeFileSync(
      tmpPath,
      [
        "# Log",
        "",
        "| # | Date | Topic | Type | Framework | Hook Formula | Pillar | Persona | Post ID | Image | Imp | Li | Co | Re | Notes |",
        "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|",
        "| 1 | 2026-04-01 | First | Story | SLAY | Curiosity | Hot Takes | Fellow | urn:li:share:1 | none | \u2014 | \u2014 | \u2014 | \u2014 | first |",
        "| 2 | 2026-04-02 | Second | Builder | MRS | Numbers | Tools | Pro | urn:li:share:2 | img.png | \u2014 | \u2014 | \u2014 | \u2014 | second |",
        "",
      ].join("\n"),
    );
  });
  afterEach(() => {
    if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
  });

  it("updates Imp/Li/Co/Re for matching post_id row", () => {
    const r = updatePostLogMetrics(
      "urn:li:share:2",
      { impressions: 3500, likes: 80, comments: 12, reposts: 4 },
      tmpPath,
    );
    expect(r.updated).toBe(true);
    const content = fs.readFileSync(tmpPath, "utf-8");
    const row2 = content.split("\n").find((l) => l.startsWith("| 2 |"));
    expect(row2).toBeDefined();
    expect(row2).toContain("3500");
    expect(row2).toContain("80");
    expect(row2).toContain("12");
    expect(row2).toContain(" 4 ");
    const row1 = content.split("\n").find((l) => l.startsWith("| 1 |"));
    expect(row1).toContain("\u2014");
  });

  it("returns error when post_id not found", () => {
    const r = updatePostLogMetrics(
      "urn:li:share:nonexistent",
      { impressions: 1, likes: 0, comments: 0, reposts: 0 },
      tmpPath,
    );
    expect(r.updated).toBe(false);
    expect(r.error).toContain("nonexistent");
  });

  it("returns error when log file missing", () => {
    const r = updatePostLogMetrics(
      "urn:li:share:1",
      { impressions: 1, likes: 0, comments: 0, reposts: 0 },
      "/tmp/no_such_file_test.md",
    );
    expect(r.updated).toBe(false);
  });
});
