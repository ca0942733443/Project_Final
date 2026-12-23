import { Router } from "express";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { pool } from "../db/pool";
import { requireRoles } from "../middleware/auth";
import { ApiError } from "../utils/api-error";
import { authenticatedUserId } from "../utils/auth-context";
import { asyncHandler } from "../utils/async-handler";
import type { AuthTokenPayload } from "../utils/auth-token";
import { openChatEventStream, publishChatEvent } from "../realtime/chat-events";
import { lineIsConfigured, sendLineTextMessage } from "../services/line";

const conversationStatuses = ["NEW", "OPEN", "PENDING", "CLOSED"] as const;
type ConversationStatus = typeof conversationStatuses[number];

interface ConversationRow {
  id: number;
  status: ConversationStatus;
  botMode: "ACTIVE" | "PAUSED";
  lastMessagePreview: string | null;
  lastMessageAt: Date | null;
  closedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  lineContact: {
    id: number;
    lineUserId: string;
    displayName: string | null;
    pictureUrl: string | null;
    customerId: number | null;
    customerName: string | null;
  };
  assignedUser: { id: number; fullName: string } | null;
}

interface ConversationSqlRow extends RowDataPacket {
  id: number;
  status: ConversationStatus;
  botMode: "ACTIVE" | "PAUSED";
  lastMessagePreview: string | null;
  lastMessageAt: Date | null;
  closedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  contactId: number;
  lineUserId: string;
  displayName: string | null;
  pictureUrl: string | null;
  customerId: number | null;
  customerName: string | null;
  assignedUserId: number | null;
  assignedUserName: string | null;
}

interface MessageRow extends RowDataPacket {
  id: number;
  direction: "INBOUND" | "OUTBOUND";
  senderType: "CUSTOMER" | "BOT" | "AGENT" | "SYSTEM";
  senderUserId: number | null;
  senderName: string | null;
  contentType: string;
  textContent: string | null;
  mediaUrl: string | null;
  payload: unknown;
  sentAt: Date;
}

interface AssignmentRow extends RowDataPacket {
  id: number;
  action: "ASSIGNED" | "UNASSIGNED" | "CLOSED" | "REOPENED";
  note: string | null;
  assignedToUserId: number | null;
  assignedToUserName: string | null;
  assignedByUserId: number | null;
  assignedByUserName: string | null;
  createdAt: Date;
}

export const chatsRouter = Router();

function positiveId(value: unknown, label: string) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new ApiError(400, `${label}ไม่ถูกต้อง`);
  return id;
}

function statusFilter(value: unknown) {
  if (typeof value !== "string" || value.trim() === "") return [] as ConversationStatus[];
  const statuses = value.split(",").map((item) => item.trim().toUpperCase());
  if (!statuses.every((status) => conversationStatuses.includes(status as ConversationStatus))) {
    throw new ApiError(400, "สถานะห้องแชทไม่ถูกต้อง");
  }
  return [...new Set(statuses)] as ConversationStatus[];
}

function toConversation(row: ConversationSqlRow): ConversationRow {
  return {
    id: row.id,
    status: row.status,
    botMode: row.botMode,
    lastMessagePreview: row.lastMessagePreview,
    lastMessageAt: row.lastMessageAt,
    closedAt: row.closedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lineContact: {
      id: row.contactId,
      lineUserId: row.lineUserId,
      displayName: row.displayName,
      pictureUrl: row.pictureUrl,
      customerId: row.customerId,
      customerName: row.customerName,
    },
    assignedUser: row.assignedUserId === null ? null : { id: row.assignedUserId, fullName: row.assignedUserName ?? "ไม่ระบุชื่อ" },
  };
}

async function findConversation(id: number) {
  const [rows] = await pool.query<ConversationSqlRow[]>(`
    SELECT
      cc.conversation_id AS id,
      cc.status,
      cc.bot_mode AS botMode,
      cc.last_message_preview AS lastMessagePreview,
      cc.last_message_at AS lastMessageAt,
      cc.closed_at AS closedAt,
      cc.created_at AS createdAt,
      cc.updated_at AS updatedAt,
      lc.line_contact_id AS contactId,
      lc.line_user_id AS lineUserId,
      lc.display_name AS displayName,
      lc.picture_url AS pictureUrl,
      lc.customer_id AS customerId,
      customer.full_name AS customerName,
      assignee.user_id AS assignedUserId,
      assignee.full_name AS assignedUserName
    FROM chat_conversations cc
    INNER JOIN line_contacts lc ON lc.line_contact_id = cc.line_contact_id
    LEFT JOIN customers customer ON customer.customer_id = lc.customer_id
    LEFT JOIN users assignee ON assignee.user_id = cc.assigned_user_id
    WHERE cc.conversation_id = ?
    LIMIT 1
  `, [id]);
  return rows[0] ? toConversation(rows[0]) : null;
}

async function ensureActiveUser(userId: number) {
  const [users] = await pool.query<Array<RowDataPacket & { id: number }>>(`
    SELECT user_id AS id FROM users WHERE user_id = ? AND status = 'ACTIVE' LIMIT 1
  `, [userId]);
  if (!users[0]) throw new ApiError(404, "ไม่พบพนักงานที่ใช้งานอยู่");
}

chatsRouter.get("/events", (_request, response) => {
  openChatEventStream(response);
});

chatsRouter.get("/", asyncHandler(async (request, response) => {
  const statuses = statusFilter(request.query.status);
  const assignee = typeof request.query.assignee === "string" ? request.query.assignee : "";
  const search = typeof request.query.search === "string" ? request.query.search.trim().slice(0, 100) : "";
  const requestedLimit = Number(request.query.limit ?? 50);
  const limit = Number.isInteger(requestedLimit) ? Math.min(Math.max(requestedLimit, 1), 100) : 50;
  const currentUserId = authenticatedUserId(response);
  const conditions: string[] = [];
  const values: Array<string | number> = [];

  if (statuses.length) {
    conditions.push(`cc.status IN (${statuses.map(() => "?").join(",")})`);
    values.push(...statuses);
  }
  if (assignee === "me") {
    conditions.push("cc.assigned_user_id = ?");
    values.push(currentUserId);
  } else if (assignee === "unassigned") {
    conditions.push("cc.assigned_user_id IS NULL");
  } else if (assignee) {
    conditions.push("cc.assigned_user_id = ?");
    values.push(positiveId(assignee, "รหัสพนักงาน"));
  }
  if (search) {
    conditions.push("(lc.display_name LIKE ? OR lc.line_user_id LIKE ? OR customer.full_name LIKE ?)");
    values.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const [rows] = await pool.query<ConversationSqlRow[]>(`
    SELECT
      cc.conversation_id AS id, cc.status, cc.bot_mode AS botMode,
      cc.last_message_preview AS lastMessagePreview, cc.last_message_at AS lastMessageAt,
      cc.closed_at AS closedAt, cc.created_at AS createdAt, cc.updated_at AS updatedAt,
      lc.line_contact_id AS contactId, lc.line_user_id AS lineUserId,
      lc.display_name AS displayName, lc.picture_url AS pictureUrl, lc.customer_id AS customerId,
      customer.full_name AS customerName, assignee.user_id AS assignedUserId,
      assignee.full_name AS assignedUserName
    FROM chat_conversations cc
    INNER JOIN line_contacts lc ON lc.line_contact_id = cc.line_contact_id
    LEFT JOIN customers customer ON customer.customer_id = lc.customer_id
    LEFT JOIN users assignee ON assignee.user_id = cc.assigned_user_id
    ${where}
    ORDER BY cc.last_message_at IS NULL ASC, cc.last_message_at DESC, cc.conversation_id DESC
    LIMIT ?
  `, [...values, limit]);
  response.json({ success: true, data: { items: rows.map(toConversation) } });
}));

chatsRouter.get("/:id", asyncHandler(async (request, response) => {
  const conversationId = positiveId(request.params.id, "รหัสห้องแชท");
  const conversation = await findConversation(conversationId);
  if (!conversation) throw new ApiError(404, "ไม่พบห้องแชท");
  const [messages] = await pool.query<MessageRow[]>(`
    SELECT
      cm.chat_message_id AS id, cm.direction, cm.sender_type AS senderType,
      cm.sender_user_id AS senderUserId, sender.full_name AS senderName,
      cm.content_type AS contentType, cm.text_content AS textContent,
      cm.media_url AS mediaUrl, cm.payload, cm.sent_at AS sentAt
    FROM chat_messages cm
    LEFT JOIN users sender ON sender.user_id = cm.sender_user_id
    WHERE cm.conversation_id = ?
    ORDER BY cm.sent_at ASC, cm.chat_message_id ASC
    LIMIT 500
  `, [conversationId]);
  const [assignments] = await pool.query<AssignmentRow[]>(`
    SELECT
      ca.chat_assignment_id AS id, ca.action, ca.note,
      ca.assigned_to_user_id AS assignedToUserId, assignedTo.full_name AS assignedToUserName,
      ca.assigned_by_user_id AS assignedByUserId, assignedBy.full_name AS assignedByUserName,
      ca.created_at AS createdAt
    FROM chat_assignments ca
    LEFT JOIN users assignedTo ON assignedTo.user_id = ca.assigned_to_user_id
    LEFT JOIN users assignedBy ON assignedBy.user_id = ca.assigned_by_user_id
    WHERE ca.conversation_id = ?
    ORDER BY ca.created_at DESC, ca.chat_assignment_id DESC
    LIMIT 100
  `, [conversationId]);
  response.json({ success: true, data: { ...conversation, messages, assignments } });
}));

chatsRouter.post("/:id/assign", requireRoles("owner", "cashier"), asyncHandler(async (request, response) => {
  const conversationId = positiveId(request.params.id, "รหัสห้องแชท");
  const actingUserId = authenticatedUserId(response);
  const auth = response.locals.auth as AuthTokenPayload;
  const requestedUserId = request.body?.userId === undefined ? actingUserId : positiveId(request.body.userId, "รหัสพนักงาน");
  if (auth.role !== "owner" && requestedUserId !== actingUserId) {
    throw new ApiError(403, "พนักงานสามารถรับเคสให้ตนเองได้เท่านั้น");
  }
  await ensureActiveUser(requestedUserId);
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [conversations] = await connection.query<Array<RowDataPacket & { id: number }>>(
      "SELECT conversation_id AS id FROM chat_conversations WHERE conversation_id = ? FOR UPDATE",
      [conversationId],
    );
    if (!conversations[0]) throw new ApiError(404, "ไม่พบห้องแชท");
    await connection.execute(`
      UPDATE chat_conversations
      SET assigned_user_id = ?, status = 'OPEN', bot_mode = 'PAUSED', closed_at = NULL
      WHERE conversation_id = ?
    `, [requestedUserId, conversationId]);
    await connection.execute(`
      INSERT INTO chat_assignments (conversation_id, assigned_to_user_id, assigned_by_user_id, action)
      VALUES (?, ?, ?, 'ASSIGNED')
    `, [conversationId, requestedUserId, actingUserId]);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  const updatedConversation = await findConversation(conversationId);
  publishChatEvent("conversation.updated", conversationId);
  response.json({ success: true, data: updatedConversation });
}));

chatsRouter.post("/:id/close", requireRoles("owner", "cashier"), asyncHandler(async (request, response) => {
  const conversationId = positiveId(request.params.id, "รหัสห้องแชท");
  const userId = authenticatedUserId(response);
  const [result] = await pool.execute<ResultSetHeader>(`
    UPDATE chat_conversations
    SET status = 'CLOSED', closed_at = NOW(), bot_mode = 'ACTIVE'
    WHERE conversation_id = ?
  `, [conversationId]);
  if (result.affectedRows === 0) throw new ApiError(404, "ไม่พบห้องแชท");
  await pool.execute(`
    INSERT INTO chat_assignments (conversation_id, assigned_to_user_id, assigned_by_user_id, action)
    SELECT conversation_id, assigned_user_id, ?, 'CLOSED'
    FROM chat_conversations WHERE conversation_id = ?
  `, [userId, conversationId]);
  const updatedConversation = await findConversation(conversationId);
  publishChatEvent("conversation.updated", conversationId);
  response.json({ success: true, data: updatedConversation });
}));

chatsRouter.post("/:id/reopen", requireRoles("owner", "cashier"), asyncHandler(async (request, response) => {
  const conversationId = positiveId(request.params.id, "รหัสห้องแชท");
  const userId = authenticatedUserId(response);
  const [result] = await pool.execute<ResultSetHeader>(`
    UPDATE chat_conversations
    SET status = 'OPEN', closed_at = NULL
    WHERE conversation_id = ?
  `, [conversationId]);
  if (result.affectedRows === 0) throw new ApiError(404, "ไม่พบห้องแชท");
  await pool.execute(`
    INSERT INTO chat_assignments (conversation_id, assigned_to_user_id, assigned_by_user_id, action)
    SELECT conversation_id, assigned_user_id, ?, 'REOPENED'
    FROM chat_conversations WHERE conversation_id = ?
  `, [userId, conversationId]);
  const updatedConversation = await findConversation(conversationId);
  publishChatEvent("conversation.updated", conversationId);
  response.json({ success: true, data: updatedConversation });
}));

chatsRouter.post("/:id/messages", requireRoles("owner", "cashier"), asyncHandler(async (request, response) => {
  const conversationId = positiveId(request.params.id, "รหัสห้องแชท");
  const userId = authenticatedUserId(response);
  const text = typeof request.body?.text === "string" ? request.body.text.trim() : "";
  if (!text) throw new ApiError(400, "กรุณาระบุข้อความ");
  if (text.length > 5_000) throw new ApiError(400, "ข้อความยาวเกิน 5,000 ตัวอักษร");

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [conversations] = await connection.query<Array<RowDataPacket & { assignedUserId: number | null; lineUserId: string }>>(`
      SELECT cc.assigned_user_id AS assignedUserId, lc.line_user_id AS lineUserId
      FROM chat_conversations cc
      INNER JOIN line_contacts lc ON lc.line_contact_id = cc.line_contact_id
      WHERE cc.conversation_id = ? FOR UPDATE
    `, [conversationId]);
    const conversation = conversations[0];
    if (!conversation) throw new ApiError(404, "ไม่พบห้องแชท");
    if (conversation.assignedUserId !== null && conversation.assignedUserId !== userId) {
      throw new ApiError(409, "ห้องแชทนี้อยู่ในความดูแลของพนักงานคนอื่น");
    }
    if (conversation.assignedUserId === null) {
      await connection.execute(`
        UPDATE chat_conversations SET assigned_user_id = ? WHERE conversation_id = ?
      `, [userId, conversationId]);
      await connection.execute(`
        INSERT INTO chat_assignments (conversation_id, assigned_to_user_id, assigned_by_user_id, action)
        VALUES (?, ?, ?, 'ASSIGNED')
      `, [conversationId, userId, userId]);
    }
    const [message] = await connection.execute<ResultSetHeader>(`
      INSERT INTO chat_messages (conversation_id, direction, sender_type, sender_user_id, content_type, text_content)
      VALUES (?, 'OUTBOUND', 'AGENT', ?, 'TEXT', ?)
    `, [conversationId, userId, text]);
    await connection.execute(`
      UPDATE chat_conversations
      SET status = 'OPEN', bot_mode = 'PAUSED', closed_at = NULL,
          last_message_preview = ?, last_message_at = NOW()
      WHERE conversation_id = ?
    `, [text.slice(0, 500), conversationId]);
    await connection.commit();
    let deliveryStatus = "PENDING";
    if (lineIsConfigured()) {
      try {
        await sendLineTextMessage(conversation.lineUserId, text);
        deliveryStatus = "SENT";
        await pool.execute(`
          UPDATE chat_messages SET delivery_status = 'SENT', delivery_error = NULL, line_sent_at = NOW()
          WHERE chat_message_id = ?
        `, [message.insertId]);
      } catch (sendError) {
        deliveryStatus = "FAILED";
        const deliveryError = sendError instanceof Error ? sendError.message.slice(0, 500) : "ส่งข้อความไป LINE ไม่สำเร็จ";
        await pool.execute(`
          UPDATE chat_messages SET delivery_status = 'FAILED', delivery_error = ? WHERE chat_message_id = ?
        `, [deliveryError, message.insertId]);
      }
    }
    publishChatEvent("message.created", conversationId);
    response.status(201).json({
      success: true,
      data: { id: message.insertId, conversationId, status: deliveryStatus },
    });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}));
