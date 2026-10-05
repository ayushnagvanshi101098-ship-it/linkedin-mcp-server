// src/tools/scrape/people.ts
import { getPage } from "../../scrape/browser.js";
import { extractSection } from "../../scrape/extractor.js";
import { withScrapeRetry } from "../../scrape/ratelimit.js";
import type { McpToolResult } from "../../middleware/errors.js";
import type { ProgressFn } from "../../middleware/progress.js";

interface PeopleSearchInput { keywords: string; location?: string; }

export async function handlePeopleSearch(
  input: PeopleSearchInput, progress: ProgressFn,
): Promise<McpToolResult> {
  const params = new URLSearchParams({ keywords: input.keywords });
  if (input.location) params.set("origin", "FACETED_SEARCH");
  if (input.location) params.set("geoUrn", input.location);
  const url = `https://www.linkedin.com/search/results/people/?${params.toString()}`;
  await progress("Searching people…", 20);
  const page = await getPage();
  const sec = await withScrapeRetry(() => extractSection(page, url), progress);
  const profileLinks = Array.from(new Set(sec.references.filter((u) => /\/in\/[^\/?#]+\/?$/.test(u)))).slice(0, 30);
  return {
    content: [{
      type: "text",
      text: `${sec.text}\n\n## Extracted profile URLs\n${profileLinks.map((u) => `- ${u}`).join("\n")}`,
    }],
  };
}
