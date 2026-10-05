// src/middleware/locks.ts
import { Mutex } from "async-mutex";

const scrapeLock = new Mutex();
const writeLock = new Mutex();

// Scrape tools share one Playwright session — universal serialize.
const SCRAPE_TOOLS = new Set([
  "linkedin_scrape_login",
  "linkedin_inbox",
  "linkedin_conversation_get",
  "linkedin_conversation_search",
  "linkedin_message_send",
  "linkedin_connect_send",
  "linkedin_profile_get",
  "linkedin_profile_sidebar",
  "linkedin_people_search",
  "linkedin_company_get",
  "linkedin_company_posts",
]);

// OAuth + scrape write tools — mutual serialize against one another.
const WRITE_TOOLS = new Set([
  "linkedin_post",
  "linkedin_drafts_publish",
  "linkedin_delete",
  "linkedin_comment",
  "linkedin_react",
  "linkedin_message_send",
  "linkedin_connect_send",
]);

export async function withLocks<T>(
  toolName: string,
  fn: () => Promise<T>,
): Promise<T> {
  const isScrape = SCRAPE_TOOLS.has(toolName);
  const isWrite = WRITE_TOOLS.has(toolName);

  if (!isScrape && !isWrite) return fn(); // lock-free read

  // Tools that are BOTH scrape and write (message_send, connect_send) take both.
  // We initiate both acquires synchronously (before any await) so they enter the
  // mutex queues ahead of any later-scheduled callers in the same microtask batch.
  if (isScrape && isWrite) {
    const scrapeP = scrapeLock.acquire();
    const writeP = writeLock.acquire();
    const releaseScrape = await scrapeP;
    const releaseWrite = await writeP;
    try {
      return await fn();
    } finally {
      releaseWrite();
      releaseScrape();
    }
  }
  if (isScrape) return scrapeLock.runExclusive(fn);
  return writeLock.runExclusive(fn);
}

// Exposed for tests/diagnostics
export function _isScrape(name: string): boolean { return SCRAPE_TOOLS.has(name); }
export function _isWrite(name: string): boolean { return WRITE_TOOLS.has(name); }
