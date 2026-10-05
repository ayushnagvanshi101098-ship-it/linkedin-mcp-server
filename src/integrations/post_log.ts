import * as fs from "node:fs";
import { POST_LOG_PATH } from "./memory_paths.js";

export interface PostLogEntry {
  date: string; // ISO date "YYYY-MM-DD"
  topic: string;
  type?: string;
  framework?: string;
  hook_formula?: string;
  pillar?: string;
  persona?: string;
  post_id: string;
  image?: string;
  notes?: string;
}

function escapeCell(s: string | undefined): string {
  if (!s) return "—";
  const cleaned = s.replace(/\|/g, "\\|").replace(/\n/g, " ").trim();
  return cleaned.length === 0 ? "—" : cleaned;
}

// Find the next row number by scanning existing rows.
function nextRowNumber(content: string): number {
  const rows = content.split("\n").filter((l) => /^\|\s*\d+\s*\|/.test(l));
  let max = 0;
  for (const row of rows) {
    const m = row.match(/^\|\s*(\d+)\s*\|/);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > max) max = n;
    }
  }
  return max + 1;
}

export interface PostLogMetrics {
  impressions: number;
  likes: number;
  comments: number;
  reposts: number;
}

// Find the row whose Post ID cell matches `postId` and rewrite its Imp/Li/Co/Re cells.
export function updatePostLogMetrics(
  postId: string,
  metrics: PostLogMetrics,
  logPath: string = POST_LOG_PATH,
): { updated: boolean; error?: string } {
  try {
    if (!fs.existsSync(logPath)) {
      return { updated: false, error: `Post log not found at ${logPath}` };
    }
    const content = fs.readFileSync(logPath, "utf-8");
    const lines = content.split("\n");
    let hit = false;
    const updated = lines.map((line) => {
      if (!/^\|\s*\d+\s*\|/.test(line)) return line;
      // Parse cells (split on unescaped pipes)
      const cells = line.split(/(?<!\\)\|/).map((c) => c.trim());
      // Expected: ["", "#", "Date", "Topic", "Type", "Framework", "Hook Formula",
      //            "Pillar", "Persona", "Post ID", "Image", "Imp", "Li", "Co",
      //            "Re", "Notes", ""] — 17 parts
      if (cells.length < 16) return line;
      if (cells[9] !== postId) return line;
      hit = true;
      cells[11] = String(metrics.impressions);
      cells[12] = String(metrics.likes);
      cells[13] = String(metrics.comments);
      cells[14] = String(metrics.reposts);
      const inner = cells.slice(1, -1).join(" | ");
      return `| ${inner} |`;
    });
    if (!hit) {
      return {
        updated: false,
        error: `No row with post_id ${postId} found in ${logPath}`,
      };
    }
    fs.writeFileSync(logPath, updated.join("\n"));
    return { updated: true };
  } catch (err) {
    return {
      updated: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function appendToPostLog(
  entry: PostLogEntry,
  logPath: string = POST_LOG_PATH,
): { appended: boolean; rowNumber?: number; error?: string } {
  try {
    if (!fs.existsSync(logPath)) {
      return { appended: false, error: `Post log not found at ${logPath}` };
    }
    const content = fs.readFileSync(logPath, "utf-8");
    const rowNum = nextRowNumber(content);

    const cells = [
      String(rowNum),
      escapeCell(entry.date),
      escapeCell(entry.topic),
      escapeCell(entry.type),
      escapeCell(entry.framework),
      escapeCell(entry.hook_formula),
      escapeCell(entry.pillar),
      escapeCell(entry.persona),
      escapeCell(entry.post_id),
      escapeCell(entry.image),
      "—",
      "—",
      "—",
      "—", // Imp Li Co Re — populated later via perf poll
      escapeCell(entry.notes),
    ];
    const newRow = `| ${cells.join(" | ")} |`;

    const out = content.endsWith("\n")
      ? content + newRow + "\n"
      : content + "\n" + newRow + "\n";
    fs.writeFileSync(logPath, out);
    return { appended: true, rowNumber: rowNum };
  } catch (err) {
    return {
      appended: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
