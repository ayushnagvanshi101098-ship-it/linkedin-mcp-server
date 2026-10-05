// src/tools/scrape/profile.ts
import { getPage } from "../../scrape/browser.js";
import { extractSection } from "../../scrape/extractor.js";
import { withScrapeRetry } from "../../scrape/ratelimit.js";
import { PERSON_SECTIONS, parseSectionsParam, personUrl } from "../../scrape/sections.js";
import type { McpToolResult } from "../../middleware/errors.js";
import type { ProgressFn } from "../../middleware/progress.js";

interface ProfileGetInput { username: string; sections?: string; }

export async function handleProfileGet(
  input: ProfileGetInput, progress: ProgressFn,
): Promise<McpToolResult> {
  const sections = parseSectionsParam(input.sections, ["main_profile"]);
  for (const s of sections) {
    if (!PERSON_SECTIONS[s]) {
      return {
        content: [{
          type: "text",
          text: `Unknown section: "${s}". Valid sections: ${Object.keys(PERSON_SECTIONS).join(", ")}`,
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
    const sec = await withScrapeRetry(() => extractSection(page, personUrl(input.username, s)), progress);
    out.push(`## ${s}\n\n${sec.text}`);
  }
  return { content: [{ type: "text", text: out.join("\n\n") }] };
}

interface SidebarInput { username: string; }

export async function handleProfileSidebar(
  input: SidebarInput, progress: ProgressFn,
): Promise<McpToolResult> {
  await progress("Loading profile sidebar…", 10);
  const page = await getPage();
  const sec = await withScrapeRetry(
    () => extractSection(page, personUrl(input.username, "main_profile")),
    progress,
  );
  const profileLinks = sec.references.filter((u) => /\/in\/[^\/?#]+\/?$/.test(u) && !u.includes(`/${input.username}/`));
  const unique = Array.from(new Set(profileLinks)).slice(0, 30);
  return {
    content: [{ type: "text", text: `Sidebar profile recommendations:\n${unique.map((u) => `- ${u}`).join("\n")}` }],
  };
}
