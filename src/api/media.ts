import * as fs from "node:fs";
import * as path from "node:path";
import { linkedinRequest } from "./client.js";
import type { ApiResult } from "../types/index.js";

export interface MediaValidation {
  valid: boolean;
  error?: string;
  filePath: string;
  size: number;
}

export function resolvePath(filePath: string): string {
  if (filePath.startsWith("~")) {
    return path.join(process.env.HOME || "", filePath.slice(1));
  }
  return filePath;
}

export function validateMedia(
  filePath: string,
  allowedExts: string[],
  maxSizeBytes: number
): MediaValidation {
  const resolved = resolvePath(filePath);

  if (!fs.existsSync(resolved)) {
    return {
      valid: false,
      error: `File not found: ${resolved}`,
      filePath: resolved,
      size: 0,
    };
  }

  const ext = path.extname(resolved).toLowerCase();
  if (!allowedExts.includes(ext)) {
    return {
      valid: false,
      error: `Unsupported format: ${ext}. Allowed: ${allowedExts.join(", ")}`,
      filePath: resolved,
      size: 0,
    };
  }

  const stats = fs.statSync(resolved);
  if (stats.size > maxSizeBytes) {
    const maxMB = Math.round(maxSizeBytes / (1024 * 1024));
    return {
      valid: false,
      error: `File too large (${Math.round(stats.size / (1024 * 1024))}MB). Maximum: ${maxMB}MB`,
      filePath: resolved,
      size: stats.size,
    };
  }

  return { valid: true, filePath: resolved, size: stats.size };
}

const IMAGE_EXTS = [".jpg", ".jpeg", ".png", ".gif"];
const IMAGE_MAX_SIZE = 10 * 1024 * 1024; // 10MB

const DOCUMENT_EXTS = [".pdf"];
const DOCUMENT_MAX_SIZE = 100 * 1024 * 1024; // 100MB

const VIDEO_EXTS = [".mp4", ".mov"];
const VIDEO_MAX_SIZE = 200 * 1024 * 1024; // 200MB

const CONTENT_TYPE_MAP: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".pdf": "application/pdf",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
};

export async function uploadImage(
  accessToken: string,
  personUrn: string,
  filePath: string
): Promise<ApiResult<{ imageUrn: string }>> {
  const validation = validateMedia(filePath, IMAGE_EXTS, IMAGE_MAX_SIZE);
  if (!validation.valid) {
    return { success: false, error: validation.error };
  }

  // Step 1: Initialize upload
  const initResult = await linkedinRequest<{
    value: { uploadUrl: string; image: string };
  }>({
    url: "/rest/images?action=initializeUpload",
    method: "POST",
    accessToken,
    body: {
      initializeUploadRequest: {
        owner: `urn:li:person:${personUrn}`,
      },
    },
  });

  if (!initResult.success || !initResult.data) {
    return {
      success: false,
      error: `Image upload init failed: ${initResult.error || "no data"}`,
    };
  }

  const { uploadUrl, image: imageUrn } = initResult.data.value;

  // Step 2: Upload binary
  const imageBuffer = fs.readFileSync(validation.filePath);
  const ext = path.extname(validation.filePath).toLowerCase();
  const contentType = CONTENT_TYPE_MAP[ext] || "application/octet-stream";

  const uploadResult = await linkedinRequest({
    url: uploadUrl,
    method: "PUT",
    accessToken,
    rawBody: imageBuffer,
    contentType,
  });

  if (!uploadResult.success) {
    return {
      success: false,
      error: `Image binary upload failed: ${uploadResult.error}`,
    };
  }

  return { success: true, data: { imageUrn } };
}

export async function uploadDocument(
  accessToken: string,
  personUrn: string,
  filePath: string
): Promise<ApiResult<{ documentUrn: string }>> {
  const validation = validateMedia(
    filePath,
    DOCUMENT_EXTS,
    DOCUMENT_MAX_SIZE
  );
  if (!validation.valid) {
    return { success: false, error: validation.error };
  }

  // Step 1: Initialize upload
  const initResult = await linkedinRequest<{
    value: { uploadUrl: string; document: string };
  }>({
    url: "/rest/documents?action=initializeUpload",
    method: "POST",
    accessToken,
    body: {
      initializeUploadRequest: {
        owner: `urn:li:person:${personUrn}`,
      },
    },
  });

  if (!initResult.success || !initResult.data) {
    return {
      success: false,
      error: `Document upload init failed: ${initResult.error || "no data"}`,
    };
  }

  const { uploadUrl, document: documentUrn } = initResult.data.value;

  // Step 2: Upload binary
  const docBuffer = fs.readFileSync(validation.filePath);

  const uploadResult = await linkedinRequest({
    url: uploadUrl,
    method: "PUT",
    accessToken,
    rawBody: docBuffer,
    contentType: "application/pdf",
  });

  if (!uploadResult.success) {
    return {
      success: false,
      error: `Document binary upload failed: ${uploadResult.error}`,
    };
  }

  return { success: true, data: { documentUrn } };
}

export async function uploadVideo(
  accessToken: string,
  personUrn: string,
  filePath: string
): Promise<ApiResult<{ videoUrn: string }>> {
  const validation = validateMedia(filePath, VIDEO_EXTS, VIDEO_MAX_SIZE);
  if (!validation.valid) {
    return { success: false, error: validation.error };
  }

  // Step 1: Initialize upload
  const initResult = await linkedinRequest<{
    value: { uploadUrl: string; video: string };
  }>({
    url: "/rest/videos?action=initializeUpload",
    method: "POST",
    accessToken,
    body: {
      initializeUploadRequest: {
        owner: `urn:li:person:${personUrn}`,
        fileSizeBytes: validation.size,
      },
    },
  });

  if (!initResult.success || !initResult.data) {
    return {
      success: false,
      error: `Video upload init failed: ${initResult.error || "no data"}`,
    };
  }

  const { uploadUrl, video: videoUrn } = initResult.data.value;

  // Step 2: Upload binary
  const videoBuffer = fs.readFileSync(validation.filePath);
  const ext = path.extname(validation.filePath).toLowerCase();
  const contentType = CONTENT_TYPE_MAP[ext] || "video/mp4";

  const uploadResult = await linkedinRequest({
    url: uploadUrl,
    method: "PUT",
    accessToken,
    rawBody: videoBuffer,
    contentType,
  });

  if (!uploadResult.success) {
    return {
      success: false,
      error: `Video binary upload failed: ${uploadResult.error}`,
    };
  }

  return { success: true, data: { videoUrn } };
}
