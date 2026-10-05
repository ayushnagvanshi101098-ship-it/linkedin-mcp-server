import { initDb, closeDb } from "./storage/db.js";
import {
  getDueSchedulesWithRetryGap,
  incrementAttempts,
  markScheduleFailed,
  markSchedulePublished,
} from "./storage/schedule.js";
import { publishDraftRow } from "./tools/publishing.js";

const MAX_ATTEMPTS = 3;
const DEFAULT_BASE_GAP_MS = 5 * 60 * 1000;

export interface SchedulerOptions {
  baseGapMs?: number;
  publish?: (draftId: string) => Promise<
    { success: true; linkedinPostId: string } | { success: false; error: string }
  >;
}

export async function runSchedulerOnce(opts: SchedulerOptions = {}): Promise<void> {
  const baseGap = opts.baseGapMs ?? DEFAULT_BASE_GAP_MS;
  const publish = opts.publish ?? ((id: string) => publishDraftRow(id));

  const due = getDueSchedulesWithRetryGap(baseGap);
  for (const sched of due) {
    try {
      const result = await publish(sched.draft_id);
      if (result.success) {
        markSchedulePublished(sched.id);
      } else {
        incrementAttempts(sched.id, result.error);
        const updatedAttempts = (sched.attempts ?? 0) + 1;
        if (updatedAttempts >= MAX_ATTEMPTS) {
          markScheduleFailed(sched.id, result.error);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      incrementAttempts(sched.id, msg);
      const updatedAttempts = (sched.attempts ?? 0) + 1;
      if (updatedAttempts >= MAX_ATTEMPTS) {
        markScheduleFailed(sched.id, msg);
      }
    }
  }
}

export async function main(): Promise<void> {
  initDb();
  try {
    await runSchedulerOnce();
  } finally {
    closeDb();
  }
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  main().catch(err => {
    console.error("[scheduler-run] fatal:", err);
    process.exit(1);
  });
}
