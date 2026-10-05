export type SafetyTier = "system" | "read_only" | "low_risk" | "high_risk";

export interface PendingAction {
  id: string;
  toolName: string;
  tier: "low_risk" | "high_risk";
  requiredKeyword: string;
  preview: string;
  payload: Record<string, unknown>;
  createdAt: number;
  expiresAt: number;
}

export type ContentType = "text" | "image" | "multi_image" | "document" | "video" | "poll";
export type Visibility = "PUBLIC" | "CONNECTIONS";
export type ApiTier = "consumer" | "community_management";

export interface PostContent {
  text: string;
  content_type: ContentType;
  media_paths?: string[];
  poll_question?: string;
  poll_options?: string[];
  poll_duration_days?: number;
  visibility: Visibility;
}

export interface Draft {
  id: string;
  text: string;
  content_type: ContentType;
  media_paths: string[];
  poll_config: { question: string; options: string[]; duration_days: number } | null;
  visibility: Visibility;
  tags: string[];
  created_at: number;
  updated_at: number;
}

export interface ScheduledPost {
  id: string;
  draft_id: string;
  scheduled_for: string;
  status: "pending" | "reminded" | "published" | "cancelled" | "failed";
  created_at: number;
  attempts?: number;
  last_error?: string | null;
  last_attempt_at?: number | null;
}

export interface PostHistoryEntry {
  id: string;
  linkedin_post_id: string | null;
  text: string;
  content_type: ContentType;
  media_paths: string[];
  visibility: Visibility;
  draft_id: string | null;
  published_at: number;
}

export interface Config {
  scopes: string[];
  api_tier: ApiTier;
}

export type ToolResult = {
  [key: string]: unknown;
  content: Array<{ type: "text"; text: string }>;
};

export interface ApiResult<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
}
