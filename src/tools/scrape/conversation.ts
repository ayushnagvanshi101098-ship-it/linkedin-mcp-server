// src/tools/scrape/conversation.ts
import { getPage } from "../../scrape/browser.js";
import { extractSection } from "../../scrape/extractor.js";
import { withScrapeRetry } from "../../scrape/ratelimit.js";
import type { McpToolResult } from "../../middleware/errors.js";
import type { ProgressFn } from "../../middleware/progress.js";

interface ConvGetInput { username?: string; thread_id?: string; }

export async function handleConversationGet(
  input: ConvGetInput, progress: ProgressFn,
): Promise<McpToolResult> {
  if (!input.username && !input.thread_id) {
    return {
      content: [{ type: "text", text: "Provide either `username` or `thread_id`." }],
      isError: true,
    };
  }
  const slug = input.thread_id ?? input.username!;
  const url = `https://www.linkedin.com/messaging/thread/${encodeURIComponent(slug)}/`;
  await progress(`Loading conversation: ${slug}…`, 20);
  const page = await getPage();
  const section = await withScrapeRetry(() => extractSection(page, url), progress);
  return { content: [{ type: "text", text: section.text }] };
}

interface ConvSearchInput { keywords: string; }

export async function handleConversationSearch(
  input: ConvSearchInput, progress: ProgressFn,
): Promise<McpToolResult> {
  const url = `https://www.linkedin.com/messaging/?keyword=${encodeURIComponent(input.keywords)}`;
  await progress(`Searching messages: "${input.keywords}"…`, 20);
  const page = await getPage();
  const section = await withScrapeRetry(() => extractSection(page, url), progress);
  return { content: [{ type: "text", text: section.text }] };
}
