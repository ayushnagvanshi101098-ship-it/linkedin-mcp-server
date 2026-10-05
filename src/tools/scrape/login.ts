// src/tools/scrape/login.ts
import { getPage, closeBrowser } from "../../scrape/browser.js";
import { saveSession } from "../../scrape/session.js";
import type { McpToolResult } from "../../middleware/errors.js";
import type { ProgressFn } from "../../middleware/progress.js";

export async function handleScrapeLogin(_input: Record<string, unknown>, progress: ProgressFn): Promise<McpToolResult> {
  await progress("Launching headed Chromium for login…", 5);
  const page = await getPage({ headed: true });
  await page.goto("https://www.linkedin.com/login", { waitUntil: "domcontentloaded" });
  await progress("Browser open. Log in manually. Waiting for the LinkedIn home feed…", 30);

  // Wait for redirect to feed (= logged in). 5 minute window.
  try {
    await page.waitForURL((u) => u.toString().includes("/feed/") || u.toString().includes("/in/"), {
      timeout: 5 * 60 * 1000,
    });
  } catch {
    await closeBrowser();
    return {
      content: [{ type: "text", text: "Login timed out after 5 minutes. Run again when ready." }],
      isError: true,
    };
  }

  await progress("Logged in. Saving session…", 80);
  const ctx = page.context();
  const path = await saveSession(ctx);
  await closeBrowser();
  await progress("Done.", 100);

  return {
    content: [{
      type: "text",
      text: `Scrape session saved to ${path} (chmod 600). You can now use the linkedin_inbox / linkedin_profile_get / etc. tools.`,
    }],
  };
}
