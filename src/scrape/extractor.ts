// src/scrape/extractor.ts
import type { Page } from "playwright";
import { assertAuthenticated } from "./session.js";
import { TargetNotFoundError, RateLimitedError } from "../types/errors.js";

const NOISE_MARKERS: RegExp[] = [
  /^About\s*\n+(?:Accessibility|Talent Solutions)[\s\S]*$/m,
  /^More profiles for you[\s\S]*$/m,
  /^People you may know[\s\S]*$/m,
  /^Explore premium profiles[\s\S]*$/m,
  /^Promoted[\s\S]{0,2000}?(?=\n\S|$)/m,
];

const NOISE_LINES = [
  "Sign in",
  "Join now",
  "Skip to main content",
  "LinkedIn Logo",
  "Show all",
  "See all",
];

export function stripLinkedInNoise(text: string): string {
  let out = text ?? "";
  for (const re of NOISE_MARKERS) out = out.replace(re, "");
  out = out
    .split("\n")
    .filter((line) => !NOISE_LINES.some((n) => line.trim() === n))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return out;
}

export interface ExtractedSection {
  text: string;
  references: string[]; // links found on the page (deduped)
}

const NAV_TIMEOUT_MS = 30_000;

const RATE_LIMIT_PATTERNS = [
  /You['']re temporarily restricted/i,
  /unusual activity/i,
  /Try again later/i,
];

export async function extractSection(
  page: Page,
  url: string,
): Promise<ExtractedSection> {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT_MS });
  // jittered pause so we don't hammer
  await page.waitForTimeout(1500 + Math.floor(Math.random() * 1000));

  // Check 404
  const status = page.url();
  assertAuthenticated(status);

  const innerText = await page.evaluate(() => document.body?.innerText ?? "");
  if (RATE_LIMIT_PATTERNS.some((re) => re.test(innerText))) {
    throw new RateLimitedError("LinkedIn returned a rate-limit interstitial.");
  }
  if (/Page not found/i.test(innerText) || /This page doesn['']t exist/i.test(innerText)) {
    throw new TargetNotFoundError(`No content at ${url}`);
  }

  const references: string[] = await page.$$eval("a[href]", (as) =>
    Array.from(new Set(as.map((a) => (a as HTMLAnchorElement).href))).slice(0, 100),
  );

  return { text: stripLinkedInNoise(innerText), references };
}
