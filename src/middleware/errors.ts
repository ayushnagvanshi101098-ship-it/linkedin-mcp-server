// src/middleware/errors.ts
import {
  LinkedInMcpError,
  AuthExpiredError,
  ScrapeAuthError,
  RateLimitedError,
  ScopeGatedError,
  BrowserNotReadyError,
  TargetNotFoundError,
  ConfirmationRequiredError,
} from "../types/errors.js";
import { writeDiagnostics } from "./diagnostics.js";

export type McpToolResult = {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
  [key: string]: unknown;
};

interface FriendlyMessage {
  headline: string;
  hint: string;
}

function classify(toolName: string, err: unknown): FriendlyMessage {
  if (err instanceof AuthExpiredError) {
    return {
      headline: "Session expired.",
      hint: "Run `linkedin_auth` to re-authorize, then retry the call.",
    };
  }
  if (err instanceof ScrapeAuthError) {
    return {
      headline: "Scraping browser is not logged in.",
      hint: "Run `linkedin_scrape_login` once. A browser will open for you to log in. The session will be saved for subsequent calls.",
    };
  }
  if (err instanceof RateLimitedError) {
    return {
      headline: "LinkedIn rate-limited the request.",
      hint: "The server already retried with backoff. Wait 1–5 minutes and try again. If it persists, reduce call frequency.",
    };
  }
  if (err instanceof TargetNotFoundError) {
    return {
      headline: "Target not found on LinkedIn.",
      hint: "Verify the username/URL in your browser. The account may be private, suspended, or misspelled.",
    };
  }
  if (err instanceof ScopeGatedError) {
    return {
      headline: "Your LinkedIn app does not have the required API scope.",
      hint: (err as Error).message,
    };
  }
  if (err instanceof BrowserNotReadyError) {
    return {
      headline: "Scraping browser failed to initialise.",
      hint: "Ensure `npx playwright install chromium` ran successfully. Then retry.",
    };
  }
  if (err instanceof ConfirmationRequiredError) {
    return {
      headline: "This action needs explicit user confirmation.",
      hint: (err as Error).message,
    };
  }
  if (err instanceof LinkedInMcpError) {
    return {
      headline: (err as Error).message,
      hint: (err as LinkedInMcpError).hint ?? "See diagnostics for details.",
    };
  }
  // Unknown
  const msg = err instanceof Error ? err.message : String(err);
  return {
    headline: `Unexpected error in ${toolName}: ${msg}`,
    hint: "See diagnostics file for stack trace and a copy-paste-ready bug report.",
  };
}

export async function withErrors(
  toolName: string,
  inputs: Record<string, unknown>,
  fn: () => Promise<McpToolResult>,
): Promise<McpToolResult> {
  try {
    return await fn();
  } catch (err) {
    const { headline, hint } = classify(toolName, err);
    const error = err instanceof Error ? err : new Error(String(err));
    const diagPath = await writeDiagnostics({ toolName, error, inputs }).catch(
      () => "<diagnostics write failed>",
    );
    const text = [
      `[ERROR] ${headline}`,
      ``,
      `What to try:`,
      `  • ${hint}`,
      ``,
      `Diagnostics file:`,
      `  ${diagPath}`,
    ].join("\n");
    return {
      content: [{ type: "text", text }],
      isError: true,
    };
  }
}
