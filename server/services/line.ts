import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../config/env";
import { ApiError } from "../utils/api-error";

const messagingApi = "https://api.line.me/v2/bot";

export type LineProfile = {
  displayName: string;
  pictureUrl?: string;
  language?: string;
};

export function lineIsConfigured() {
  return Boolean(env.line.channelSecret && env.line.channelAccessToken);
}

export function verifyLineSignature(rawBody: Buffer, signature: string | undefined) {
  if (!env.line.channelSecret || !signature) return false;
  const expected = createHmac("sha256", env.line.channelSecret).update(rawBody).digest("base64");
  const receivedBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  return receivedBuffer.length === expectedBuffer.length && timingSafeEqual(receivedBuffer, expectedBuffer);
}

async function lineRequest(path: string, init: RequestInit) {
  if (!env.line.channelAccessToken) throw new ApiError(503, "ยังไม่ได้ตั้งค่า LINE_CHANNEL_ACCESS_TOKEN");
  let response: Response;
  try {
    response = await fetch(`${messagingApi}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${env.line.channelAccessToken}`,
        ...init.headers,
      },
    });
  } catch {
    throw new ApiError(502, "ไม่สามารถเชื่อมต่อ LINE Messaging API");
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { message?: unknown } | null;
    const message = typeof payload?.message === "string" ? payload.message : `HTTP ${response.status}`;
    throw new ApiError(502, `LINE Messaging API ตอบกลับข้อผิดพลาด: ${message}`);
  }
  return response;
}

export async function getLineProfile(lineUserId: string): Promise<LineProfile | null> {
  try {
    const response = await lineRequest(`/profile/${encodeURIComponent(lineUserId)}`, { method: "GET" });
    const profile = await response.json() as { displayName?: unknown; pictureUrl?: unknown; language?: unknown };
    if (typeof profile.displayName !== "string") return null;
    return {
      displayName: profile.displayName,
      pictureUrl: typeof profile.pictureUrl === "string" ? profile.pictureUrl : undefined,
      language: typeof profile.language === "string" ? profile.language : undefined,
    };
  } catch {
    return null;
  }
}

export async function sendLineTextMessage(lineUserId: string, text: string) {
  await lineRequest("/message/push", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ to: lineUserId, messages: [{ type: "text", text }] }),
  });
}
