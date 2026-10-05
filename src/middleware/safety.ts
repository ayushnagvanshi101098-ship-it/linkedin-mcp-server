import { randomUUID } from "node:crypto";
import type { SafetyTier, PendingAction } from "../types/index.js";

export interface ConfirmResult {
  success: boolean;
  toolName?: string;
  payload?: Record<string, unknown>;
  error?: string;
}

export type SafetyWrappedResult = {
  allowed: true;
} | {
  allowed: false;
  pendingAction: PendingAction;
};

export const TOOL_TIERS: Record<string, SafetyTier> = {
  // System
  linkedin_auth: "system",
  linkedin_confirm: "system",
  linkedin_scheduler_install: "system",
  linkedin_scheduler_uninstall: "system",
  // Read-only
  linkedin_status: "read_only",
  linkedin_drafts_list: "read_only",
  linkedin_drafts_get: "read_only",
  linkedin_posts_history: "read_only",
  linkedin_schedule_list: "read_only",
  linkedin_lint: "read_only",
  linkedin_preview: "read_only",
  linkedin_scheduler_status: "read_only",
  // Low-risk
  linkedin_drafts_save: "low_risk",
  linkedin_drafts_delete: "low_risk",
  linkedin_schedule_add: "low_risk",
  linkedin_schedule_remove: "low_risk",
  linkedin_react: "low_risk",
  linkedin_comment: "low_risk",
  linkedin_perf_poll: "low_risk",
  // High-risk
  linkedin_post: "high_risk",
  linkedin_drafts_publish: "high_risk",
  linkedin_delete: "high_risk",
  // v2.1 scrape side
  linkedin_scrape_login: "system",
  linkedin_scrape_status: "read_only",
  linkedin_inbox: "read_only",
  linkedin_conversation_get: "read_only",
  linkedin_conversation_search: "read_only",
  linkedin_message_send: "high_risk",
  linkedin_connect_send: "high_risk",
  linkedin_profile_get: "read_only",
  linkedin_profile_sidebar: "read_only",
  linkedin_people_search: "read_only",
  linkedin_company_get: "read_only",
  linkedin_company_posts: "read_only",
  linkedin_post_engagement: "read_only",
};

export const KEYWORDS: Record<string, string> = {
  linkedin_post: "POST IT",
  linkedin_drafts_publish: "POST IT",
  linkedin_delete: "DELETE IT",
  linkedin_message_send: "SEND IT",
  linkedin_connect_send: "SEND IT",
};

export const BYPASS_KEYWORD = "OVERRIDE LINT";

const EXPIRY_MS = 5 * 60 * 1000; // 5 minutes

const pendingActions = new Map<string, PendingAction>();

export function getToolTier(toolName: string): SafetyTier {
  return TOOL_TIERS[toolName] ?? "high_risk";
}

export function getRequiredKeyword(toolName: string): string {
  return KEYWORDS[toolName] ?? "CONFIRM";
}

export function createPendingAction(
  toolName: string,
  tier: "low_risk" | "high_risk",
  requiredKeyword: string,
  preview: string,
  payload: Record<string, unknown>
): PendingAction {
  const now = Date.now();
  const action: PendingAction = {
    id: randomUUID(),
    toolName,
    tier,
    requiredKeyword,
    preview,
    payload,
    createdAt: now,
    expiresAt: now + EXPIRY_MS,
  };
  pendingActions.set(action.id, action);
  return action;
}

export function getPendingAction(id: string): PendingAction | null {
  return pendingActions.get(id) ?? null;
}

export function confirmAction(id: string, keyword: string, bypassKeyword?: string): ConfirmResult {
  const action = pendingActions.get(id);

  if (!action) {
    return { success: false, error: `No pending action found with ID: ${id}` };
  }

  if (Date.now() > action.expiresAt) {
    pendingActions.delete(id);
    return { success: false, error: `Action has expired. Please try again.` };
  }

  if (keyword !== action.requiredKeyword) {
    return {
      success: false,
      error: `Wrong keyword. Expected "${action.requiredKeyword}" to confirm this action.`,
    };
  }

  // If pending action requires lint bypass, also check bypass keyword
  if (action.payload.bypass_lint === true) {
    if (bypassKeyword !== BYPASS_KEYWORD) {
      return {
        success: false,
        error: `This action has bypass_lint=true. Also provide "${BYPASS_KEYWORD}" as the bypass keyword.`,
      };
    }
  }

  pendingActions.delete(id);
  return {
    success: true,
    toolName: action.toolName,
    payload: action.payload,
  };
}

export function cleanupExpired(): void {
  const now = Date.now();
  for (const [id, action] of pendingActions) {
    if (now > action.expiresAt) {
      pendingActions.delete(id);
    }
  }
}
