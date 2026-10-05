// src/scrape/browser.ts
import { chromium as playwrightChromium } from "playwright";
// playwright-extra wraps the playwright chromium binding so puppeteer-extra plugins can attach.
// The stealth plugin is the same anti-detection trick Patchright uses.
import * as playwrightExtra from "playwright-extra";
import StealthPlugin from "puppeteer-extra-plugin-stealth";
import type { Browser, BrowserContext, Page } from "playwright";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { BrowserNotReadyError } from "../types/errors.js";

const chromium = (playwrightExtra as any).chromium ?? playwrightChromium;
try { chromium.use(StealthPlugin()); } catch { /* idempotent */ }

const IDLE_TIMEOUT_MS = 5 * 60 * 1000;

let browser: Browser | null = null;
let context: BrowserContext | null = null;
let page: Page | null = null;
let idleTimer: NodeJS.Timeout | null = null;

function home(): string {
  return process.env.LINKEDIN_MCP_HOME ?? join(homedir(), ".linkedin-mcp");
}

function sessionPath(): string {
  return join(home(), "scrape-session.json");
}

function resetIdleTimer(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { void closeBrowser(); }, IDLE_TIMEOUT_MS);
}

export async function getPage(opts?: { headed?: boolean }): Promise<Page> {
  resetIdleTimer();
  if (page && !page.isClosed()) return page;

  const headless = !opts?.headed && process.env.LINKEDIN_SCRAPE_HEADLESS !== "false";
  try {
    if (!browser) browser = await chromium.launch({ headless });
    if (!context) {
      const storageState = existsSync(sessionPath()) ? sessionPath() : undefined;
      context = await browser!.newContext({
        storageState,
        viewport: { width: 1280, height: 800 },
        userAgent:
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0 Safari/537.36",
      });
    }
    page = await context.newPage();
    return page;
  } catch (err) {
    throw new BrowserNotReadyError(
      `Could not start Playwright Chromium: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export async function closeBrowser(): Promise<void> {
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  try { await page?.close(); } catch { /* ignore */ }
  try { await context?.close(); } catch { /* ignore */ }
  try { await browser?.close(); } catch { /* ignore */ }
  page = null; context = null; browser = null;
}

export function getSessionPath(): string { return sessionPath(); }
export function getHome(): string { return home(); }
