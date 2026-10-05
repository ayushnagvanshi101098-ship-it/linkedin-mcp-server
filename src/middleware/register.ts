// src/middleware/register.ts
import { withLocks } from "./locks.js";
import { withErrors, type McpToolResult } from "./errors.js";
import { makeProgress, type ProgressFn } from "./progress.js";

export type WrappedHandler<I> = (
  input: I,
  extra: any,
) => Promise<McpToolResult>;

export type InnerHandler<I> = (
  input: I,
  progress: ProgressFn,
) => Promise<McpToolResult>;

export function wrapHandler<I>(
  toolName: string,
  handler: InnerHandler<I>,
): WrappedHandler<I> {
  return async (input, extra) => {
    const progress = makeProgress(extra);
    return withErrors(toolName, input as Record<string, unknown>, async () =>
      withLocks(toolName, async () => handler(input, progress)),
    );
  };
}
