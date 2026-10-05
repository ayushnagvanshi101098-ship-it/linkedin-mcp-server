// src/scrape/ratelimit.ts
import { RateLimitedError } from "../types/errors.js";
import type { ProgressFn } from "../middleware/progress.js";

export interface RetryOpts {
  initialMs?: number;
  maxRetries?: number;
}

export async function withScrapeRetry<T>(
  fn: () => Promise<T>,
  progress?: ProgressFn,
  opts: RetryOpts = {},
): Promise<T> {
  const initial = opts.initialMs ?? 5000;
  const max = opts.maxRetries ?? 2;
  let lastErr: unknown;
  for (let i = 0; i <= max; i++) {
    try {
      return await fn();
    } catch (err) {
      if (!(err instanceof RateLimitedError)) throw err;
      lastErr = err;
      if (i === max) break;
      const delay = initial * Math.pow(2, i);
      await progress?.(`Rate-limited. Backing off ${delay}ms before retry ${i + 1}/${max}…`);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
}
