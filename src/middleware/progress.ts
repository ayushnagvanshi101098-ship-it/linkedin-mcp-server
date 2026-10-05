// src/middleware/progress.ts
export type ProgressFn = (message: string, progress?: number, total?: number) => Promise<void>;

interface ExtraLike {
  _meta?: { progressToken?: string | number };
  sendNotification: (n: { method: string; params: Record<string, unknown> }) => Promise<void> | void;
}

export function makeProgress(extra: ExtraLike): ProgressFn {
  const token = extra?._meta?.progressToken;
  if (token === undefined || token === null) {
    return async () => {};
  }
  return async (message: string, progress = 0, total = 100) => {
    await extra.sendNotification({
      method: "notifications/progress",
      params: { progressToken: token, progress, total, message },
    });
  };
}
