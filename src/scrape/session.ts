// src/scrape/session.ts
import { existsSync, statSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { getSessionPath } from "./browser.js";
import type { BrowserContext } from "playwright";
import { ScrapeAuthError } from "../types/errors.js";

export interface SessionStatus {
  exists: boolean;
  path: string;
  ageMs?: number;
  modeOctal?: string;
}

export async function sessionStatus(): Promise<SessionStatus> {
  const path = getSessionPath();
  if (!existsSync(path)) return { exists: false, path };
  const st = statSync(path);
  return {
    exists: true,
    path,
    ageMs: Math.max(0, Date.now() - st.mtimeMs),
    modeOctal: (st.mode & 0o777).toString(8),
  };
}

export async function saveSession(context: BrowserContext): Promise<string> {
  const path = getSessionPath();
  const state = await context.storageState();
  await writeFile(path, JSON.stringify(state, null, 2), { encoding: "utf8", mode: 0o600 });
  return path;
}

const AUTH_FAIL_PATTERNS = [/\/login/, /\/authwall/, /\/checkpoint/, /\/uas\/login/];

export function assertAuthenticated(currentUrl: string): void {
  for (const re of AUTH_FAIL_PATTERNS) {
    if (re.test(currentUrl)) {
      throw new ScrapeAuthError(
        `LinkedIn redirected to ${currentUrl} — scraping session is not authenticated.`,
      );
    }
  }
}
