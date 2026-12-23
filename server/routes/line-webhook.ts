import { Router } from "express";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { pool } from "../db/pool";
import { publishChatEvent } from "../realtime/chat-events";
import { getLineProfile, lineIsConfigured, verifyLineSignature } from "../services/line";

type LineEvent = {
  type?: unknown;
  webhookEventId?: unknown;
  timestamp?: unknown;
  replyToken?: unknown;
  source?: { type?: unknown; userId?: unknown };
  message?: { id?: unknown; type?: unknown; text?: unknown };
  postback?: { data?: unknown };
};

export const lineWebhookRouter = Router();

function eventDate(timestamp: unknown) {
  const value = Number(timestamp);
  return Number.isFinite(value) && value > 0 ? new Date(value) : new Date();
}

function messageContent(event: LineEvent) {
  if (event.type === "postback") {
    return { contentType: "POSTBACK", text: typeof event.postback?.data === "string" ? event.postback.data : "[postback]", messageId: null };
  }
  const type = typeof event.message?.type === "string" ? event.message.type.toUpperCase() : "SYSTEM";
  const contentType = ["TEXT", "IMAGE", "VIDEO", "AUDIO", "FILE", "STICKER"].includes(type) ? type : "SYSTEM";
  const text = typeof event.message?.text === "string" ? event.message.text : `[${contentType.toLowerCase()}]`;
  return { contentType, text, messageId: typeof event.message?.id === "string" ? event.message.id : null };
}

async function upsertContact(lineUserId: string) {
  const profile = await getLineProfile(lineUserId);
  const [result] = await pool.execute<ResultSetHeader>(`
    INSERT INTO line_contacts (line_user_id, display_name, picture_url, language, last_seen_at)
    VALUES (?, ?, ?, ?, NOW())
    ON DUPLICATE KEY UPDATE
      line_contact_id = LAST_INSERT_ID(line_contact_id),
      display_name = COALESCE(VALUES(display_name), display_name),
      picture_url = COALESCE(VALUES(picture_url), picture_url),
      language = COALESCE(VALUES(language), language),
      last_seen_at = NOW()
  `, [lineUserId, profile?.displayName ?? null, profile?.pictureUrl ?? null, profile?.language ?? null]);
  return result.insertId;
}

async function ensureConversation(contactId: number) {
  const [result] = await pool.execute<ResultSetHeader>(`
    INSERT INTO chat_conversations (line_contact_id)
    VALUES (?)
    ON DUPLICATE KEY UPDATE conversation_id = LAST_INSERT_ID(conversation_id)
  `, [contactId]);
  return result.insertId;
}

async function processEvent(event: LineEvent) {
  const lineUserId = typeof event.source?.userId === "string" && event.source.type === "user" ? event.source.userId : null;
  if (!lineUserId || !["message", "postback", "follow"].includes(String(event.type))) return;
  const contactId = await upsertContact(lineUserId);
  const conversationId = await ensureConversation(contactId);
  if (event.type === "follow") {
    publishChatEvent("conversation.updated", conversationId);
    return;
  }

  const content = messageContent(event);
  const webhookEventId = typeof event.webhookEventId === "string" ? event.webhookEventId : null;
  const [insert] = await pool.execute<ResultSetHeader>(`
    INSERT IGNORE INTO chat_messages (
      conversation_id, direction, sender_type, content_type, text_content,
      line_message_id, line_event_id, payload, sent_at, delivery_status
    ) VALUES (?, 'INBOUND', 'CUSTOMER', ?, ?, ?, ?, ?, ?, 'SENT')
  `, [
    conversationId,
    content.contentType,
    content.text,
    content.messageId,
    webhookEventId,
    JSON.stringify(event),
    eventDate(event.timestamp),
  ]);
  if (insert.affectedRows === 0) return;
  await pool.execute(`
    UPDATE chat_conversations
    SET status = CASE WHEN status = 'CLOSED' THEN 'NEW' ELSE status END,
        last_message_preview = ?, last_message_at = ?
    WHERE conversation_id = ?
  `, [content.text.slice(0, 500), eventDate(event.timestamp), conversationId]);
  publishChatEvent("message.created", conversationId);
}

lineWebhookRouter.post("/", (request, response) => {
  const rawBody = request.body;
  const signature = request.header("x-line-signature");
  if (!lineIsConfigured()) {
    response.status(503).json({ success: false, error: "LINE webhook ยังไม่ได้ตั้งค่า" });
    return;
  }
  if (!Buffer.isBuffer(rawBody) || !verifyLineSignature(rawBody, signature)) {
    response.status(401).json({ success: false, error: "LINE signature ไม่ถูกต้อง" });
    return;
  }
  let payload: { events?: unknown };
  try { payload = JSON.parse(rawBody.toString("utf8")) as { events?: unknown }; }
  catch { response.status(400).json({ success: false, error: "LINE webhook ไม่ใช่ JSON ที่ถูกต้อง" }); return; }
  response.status(200).json({ success: true });
  if (!Array.isArray(payload.events)) return;
  void Promise.allSettled(payload.events.map((event) => processEvent(event as LineEvent))).then((results) => {
    for (const result of results) if (result.status === "rejected") console.error("LINE webhook processing failed", result.reason);
  });
});
