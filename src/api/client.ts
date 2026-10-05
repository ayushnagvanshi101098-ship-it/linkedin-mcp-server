import type { ApiResult } from "../types/index.js";

const LINKEDIN_API = "https://api.linkedin.com";
const MAX_RETRIES = 3;
const BASE_BACKOFF_MS = 1000;

export interface LinkedInRequestOptions {
  url: string;
  method?: "GET" | "POST" | "PUT" | "DELETE";
  accessToken: string;
  body?: Record<string, unknown>;
  rawBody?: Buffer;
  contentType?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

async function doFetch<T>(
  opts: LinkedInRequestOptions,
  accessToken: string
): Promise<{ status: number; result: ApiResult<T> | null; retryAfter?: number }> {
  const fullUrl = opts.url.startsWith("http") ? opts.url : `${LINKEDIN_API}${opts.url}`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    "LinkedIn-Version": "202601",
    "X-Restli-Protocol-Version": "2.0.0",
  };
  if (opts.rawBody) headers["Content-Type"] = opts.contentType || "application/octet-stream";
  else if (opts.body) headers["Content-Type"] = "application/json";

  const res = await fetch(fullUrl, {
    method: opts.method || "GET",
    headers,
    body: opts.rawBody
      ? new Uint8Array(opts.rawBody)
      : opts.body ? JSON.stringify(opts.body) : undefined,
  });

  if (res.status === 429) {
    const retryAfter = parseInt(res.headers.get("retry-after") || "0", 10);
    return { status: 429, result: null, retryAfter };
  }

  if (res.status >= 500) {
    return { status: res.status, result: null };
  }

  if (res.status >= 200 && res.status < 300) {
    if (res.status === 201) {
      const restliId = res.headers.get("x-restli-id");
      let data: T | undefined;
      try {
        const text = await res.text();
        data = text ? (JSON.parse(text) as T) : undefined;
      } catch { /* empty body OK */ }
      return { status: res.status, result: { success: true, data: (data || { id: restliId }) as T } };
    }
    if (res.status === 204) return { status: 204, result: { success: true } };
    try {
      const data = (await res.json()) as T;
      return { status: res.status, result: { success: true, data } };
    } catch {
      return { status: res.status, result: { success: true } };
    }
  }

  // 4xx other than 429 — don't retry
  const errorBody = await res.text();
  return {
    status: res.status,
    result: { success: false, error: `LinkedIn API error ${res.status}: ${errorBody}` },
  };
}

export async function linkedinRequest<T = unknown>(
  options: LinkedInRequestOptions
): Promise<ApiResult<T>> {
  let accessToken = options.accessToken;
  let refreshed = false;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const { status, result, retryAfter } = await doFetch<T>(options, accessToken);

      // 401: try refresh once
      if (status === 401 && !refreshed) {
        const newToken = await tryRefresh();
        if (newToken) {
          accessToken = newToken;
          refreshed = true;
          continue;
        }
        return { success: false, error: "Session expired. Run linkedin_auth." };
      }

      // Retryable: 429, 5xx
      if (status === 429 || status >= 500) {
        if (attempt >= MAX_RETRIES) {
          return {
            success: false,
            error: status === 429
              ? `LinkedIn API rate limit hit after ${MAX_RETRIES} retries.`
              : `LinkedIn API error ${status} after ${MAX_RETRIES} retries.`,
          };
        }
        const delay = retryAfter != null && retryAfter > 0
          ? retryAfter * 1000
          : BASE_BACKOFF_MS * Math.pow(2, attempt);
        await sleep(delay);
        continue;
      }

      if (result) return result;
      return { success: false, error: `Unexpected status ${status}` };
    } catch (err) {
      if (attempt >= MAX_RETRIES) {
        return {
          success: false,
          error: `Network error: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
      await sleep(BASE_BACKOFF_MS * Math.pow(2, attempt));
    }
  }

  return { success: false, error: "Max retries exceeded" };
}

async function tryRefresh(): Promise<string | null> {
  const { getStoredToken, refreshAccessToken } = await import("./auth.js");
  const stored = getStoredToken();
  if (!stored?.refresh_token) return null;
  const clientId = process.env.LINKEDIN_CLIENT_ID;
  const clientSecret = process.env.LINKEDIN_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  const refreshed = await refreshAccessToken(stored.refresh_token, clientId, clientSecret);
  return refreshed?.access_token || null;
}

export function scopeGatedError(
  feature: string,
  requiredScope: string
): ApiResult {
  return {
    success: false,
    error: [
      `${feature} requires the Community Management API.`,
      ``,
      `Your app currently has Consumer-tier access, which only supports:`,
      `  - openid, profile, w_member_social`,
      ``,
      `To upgrade:`,
      `  1. Go to https://www.linkedin.com/developers/apps`,
      `  2. Select your app \u2192 Products tab`,
      `  3. Request access to "Community Management API"`,
      `  4. Once approved, add scope "${requiredScope}" to your app`,
      `  5. Update ~/.linkedin-mcp/config.json with api_tier: "community_management"`,
    ].join("\n"),
  };
}
