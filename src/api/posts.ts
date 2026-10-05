import { linkedinRequest } from "./client.js";
import type { ApiResult } from "../types/index.js";
import type { Visibility } from "../types/index.js";

function buildDistribution() {
  return {
    feedDistribution: "MAIN_FEED",
    targetEntities: [],
    thirdPartyDistributionChannels: [],
  };
}

function buildBasePost(
  personUrn: string,
  text: string,
  visibility: Visibility = "PUBLIC"
) {
  return {
    author: `urn:li:person:${personUrn}`,
    commentary: text,
    visibility,
    distribution: buildDistribution(),
    lifecycleState: "PUBLISHED",
  };
}

export async function createTextPost(
  accessToken: string,
  personUrn: string,
  text: string,
  visibility: Visibility = "PUBLIC"
): Promise<ApiResult<{ id: string }>> {
  return linkedinRequest<{ id: string }>({
    url: "/rest/posts",
    method: "POST",
    accessToken,
    body: buildBasePost(personUrn, text, visibility),
  });
}

export async function createImagePost(
  accessToken: string,
  personUrn: string,
  text: string,
  imageUrn: string,
  visibility: Visibility = "PUBLIC"
): Promise<ApiResult<{ id: string }>> {
  return linkedinRequest<{ id: string }>({
    url: "/rest/posts",
    method: "POST",
    accessToken,
    body: {
      ...buildBasePost(personUrn, text, visibility),
      content: {
        media: {
          title: "Image",
          id: imageUrn,
        },
      },
    },
  });
}

export async function createMultiImagePost(
  accessToken: string,
  personUrn: string,
  text: string,
  imageUrns: string[],
  visibility: Visibility = "PUBLIC"
): Promise<ApiResult<{ id: string }>> {
  return linkedinRequest<{ id: string }>({
    url: "/rest/posts",
    method: "POST",
    accessToken,
    body: {
      ...buildBasePost(personUrn, text, visibility),
      content: {
        multiImage: {
          images: imageUrns.map((urn) => ({
            id: urn,
          })),
        },
      },
    },
  });
}

export async function createDocumentPost(
  accessToken: string,
  personUrn: string,
  text: string,
  documentUrn: string,
  visibility: Visibility = "PUBLIC"
): Promise<ApiResult<{ id: string }>> {
  return linkedinRequest<{ id: string }>({
    url: "/rest/posts",
    method: "POST",
    accessToken,
    body: {
      ...buildBasePost(personUrn, text, visibility),
      content: {
        media: {
          title: "Document",
          id: documentUrn,
        },
      },
    },
  });
}

export async function createPollPost(
  accessToken: string,
  personUrn: string,
  text: string,
  question: string,
  options: string[],
  durationDays: number = 3,
  visibility: Visibility = "PUBLIC"
): Promise<ApiResult<{ id: string }>> {
  // LinkedIn supports 2-4 poll options, duration 1/3/7/14 days
  const validDurations = [1, 3, 7, 14];
  const duration = validDurations.includes(durationDays) ? durationDays : 3;

  return linkedinRequest<{ id: string }>({
    url: "/rest/posts",
    method: "POST",
    accessToken,
    body: {
      ...buildBasePost(personUrn, text, visibility),
      content: {
        poll: {
          question,
          options: options.map((text) => ({ text })),
          settings: {
            duration: `DAY_${duration}`,
          },
        },
      },
    },
  });
}

export async function createVideoPost(
  accessToken: string,
  personUrn: string,
  text: string,
  videoUrn: string,
  visibility: Visibility = "PUBLIC"
): Promise<ApiResult<{ id: string }>> {
  return linkedinRequest<{ id: string }>({
    url: "/rest/posts",
    method: "POST",
    accessToken,
    body: {
      ...buildBasePost(personUrn, text, visibility),
      content: {
        media: {
          title: "Video",
          id: videoUrn,
        },
      },
    },
  });
}

export async function deletePost(
  accessToken: string,
  postId: string
): Promise<ApiResult> {
  return linkedinRequest({
    url: `/rest/posts/${encodeURIComponent(postId)}`,
    method: "DELETE",
    accessToken,
  });
}
