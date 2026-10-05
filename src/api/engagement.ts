import { scopeGatedError } from "./client.js";
import type { ApiResult } from "../types/index.js";

export interface EngagementCounts {
  likes: number;
  comments: number;
  shares: number;
  impressions: number;
}

export async function fetchPostEngagement(
  postUrn: string,
  accessToken: string,
): Promise<ApiResult<EngagementCounts>> {
  const url = `https://api.linkedin.com/rest/socialActions/${encodeURIComponent(postUrn)}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "LinkedIn-Version": "202601",
      "X-Restli-Protocol-Version": "2.0.0",
    },
  });
  if (res.status === 403 || res.status === 401) {
    return scopeGatedError("linkedin_post_engagement", "r_organization_social") as ApiResult<EngagementCounts>;
  }
  if (!res.ok) return { success: false, error: `LinkedIn API ${res.status}` };
  const data = await res.json() as Record<string, number | undefined>;
  return {
    success: true,
    data: {
      likes:       data.numLikes       ?? 0,
      comments:    data.numComments    ?? 0,
      shares:      data.numShares      ?? 0,
      impressions: data.numImpressions ?? 0,
    },
  };
}
