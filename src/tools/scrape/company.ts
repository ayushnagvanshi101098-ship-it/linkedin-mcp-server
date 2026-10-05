// src/tools/scrape/company.ts
import { getPage } from "../../scrape/browser.js";
import { extractSection } from "../../scrape/extractor.js";
import { withScrapeRetry } from "../../scrape/ratelimit.js";
import { COMPANY_SECTIONS, parseSectionsParam, companyUrl } from "../../scrape/sections.js";
import type { McpToolResult } from "../../middleware/errors.js";
import type { ProgressFn } from "../../middleware/progress.js";

interface CompanyGetInput { slug: string; sections?: string; }

export async function handleCompanyGet(
  input: CompanyGetInput, progress: ProgressFn,
): Promise<McpToolResult> {
  const sections = parseSectionsParam(input.sections, ["main_profile"]);
  for (const s of sections) {
    if (!COMPANY_SECTIONS[s]) {
      return {
        content: [{
          type: "text",
          text: `Unknown company section: "${s}". Valid: ${Object.keys(COMPANY_SECTIONS).join(", ")}`,
        }],
        isError: true,
      };
    }
  }
  const page = await getPage();
  const out: string[] = [];
  let i = 0;
  for (const s of sections) {
    i++;
    await progress(`Loading section: ${s} (${i}/${sections.length})…`, Math.floor((i / sections.length) * 90));
    const sec = await withScrapeRetry(() => extractSection(page, companyUrl(input.slug, s)), progress);
    out.push(`## ${s}\n\n${sec.text}`);
  }
  return { content: [{ type: "text", text: out.join("\n\n") }] };
}

interface CompanyPostsInput { slug: string; }

export async function handleCompanyPosts(
  input: CompanyPostsInput, progress: ProgressFn,
): Promise<McpToolResult> {
  await progress("Loading company posts…", 10);
  const page = await getPage();
  const sec = await withScrapeRetry(
    () => extractSection(page, companyUrl(input.slug, "posts")),
    progress,
  );
  return { content: [{ type: "text", text: sec.text }] };
}
