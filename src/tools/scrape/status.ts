// src/tools/scrape/status.ts
import { sessionStatus } from "../../scrape/session.js";
import type { McpToolResult } from "../../middleware/errors.js";

export async function handleScrapeStatus(): Promise<McpToolResult> {
  const s = await sessionStatus();
  if (!s.exists) {
    return {
      content: [{
        type: "text",
        text: `No scraping session found at ${s.path}.\nRun \`linkedin_scrape_login\` to create one.`,
      }],
    };
  }
  const ageMin = Math.floor((s.ageMs ?? 0) / 60000);
  return {
    content: [{
      type: "text",
      text: [
        `Scraping session present.`,
        `  path:  ${s.path}`,
        `  age:   ${ageMin} min`,
        `  mode:  ${s.modeOctal}`,
      ].join("\n"),
    }],
  };
}
