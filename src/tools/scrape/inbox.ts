// src/tools/scrape/inbox.ts
import { getPage } from "../../scrape/browser.js";
import { extractSection } from "../../scrape/extractor.js";
import { withScrapeRetry } from "../../scrape/ratelimit.js";
import type { McpToolResult } from "../../middleware/errors.js";
import type { ProgressFn } from "../../middleware/progress.js";

interface InboxInput {
  limit?: number;
}

export async function handleInbox(input: InboxInput, progress: ProgressFn): Promise<McpToolResult> {
  const limit = Math.max(1, Math.min(50, input.limit ?? 20));
  await progress("Loading inbox…", 10);
  const page = await getPage();
  const section = await withScrapeRetry(
    () => extractSection(page, "https://www.linkedin.com/messaging/"),
    progress,
  );
  await progress("Done.", 100);
  // The extractor returns the full inbox listing; the LLM can pick the top N from text.
  const truncated = section.text.split("\n").slice(0, limit * 6).join("\n");
  return {
    content: [{ type: "text", text: `Inbox (top ${limit} conversations):\n\n${truncated}` }],
  };
}
