"use client";

import { CheckCircle2, CircleDot, MessageCircle, RefreshCw, Send, UserRound, XCircle } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import AdminShell from "../_components/AdminShell";
import { apiFetch, errorMessage } from "../_lib/api";
import { subscribeToChatEvents } from "../_lib/chat-events";

type Status = "NEW" | "OPEN" | "PENDING" | "CLOSED";
type Conversation = {
  id: number; status: Status; botMode: "ACTIVE" | "PAUSED"; lastMessagePreview: string | null; lastMessageAt: string | null;
  lineContact: { displayName: string | null; lineUserId: string; pictureUrl: string | null; customerName: string | null };
  assignedUser: { id: number; fullName: string } | null;
};
type Message = { id: number; direction: "INBOUND" | "OUTBOUND"; senderType: string; senderName: string | null; contentType: string; textContent: string | null; sentAt: string };
type Detail = Conversation & { messages: Message[]; assignments: Array<{ id: number; action: string; createdAt: string }> };

const statusLabels: Record<Status, string> = { NEW: "ใหม่", OPEN: "กำลังดูแล", PENDING: "รอติดตาม", CLOSED: "ปิดแล้ว" };

function displayName(conversation: Conversation) {
  return conversation.lineContact.displayName || conversation.lineContact.customerName || "ลูกค้า LINE";
}

export default function ChatInboxScreen() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [filter, setFilter] = useState<"all" | "mine" | "new">("all");
  const [reply, setReply] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [realtimeConnected, setRealtimeConnected] = useState(false);

  const loadConversations = useCallback(async (showLoading = false) => {
    if (showLoading) setLoading(true);
    const query = filter === "mine" ? "?assignee=me" : filter === "new" ? "?status=NEW" : "";
    try {
      const data = await apiFetch<{ items: Conversation[] }>(`/chats${query}`);
      setConversations(data.items);
      setSelectedId((current) => current ?? data.items[0]?.id ?? null);
      setError("");
    } catch (loadError) { setError(errorMessage(loadError)); }
    finally { if (showLoading) setLoading(false); }
  }, [filter]);

  const loadDetail = useCallback(async (id: number) => {
    try { setDetail(await apiFetch<Detail>(`/chats/${id}`)); }
    catch (loadError) { setError(errorMessage(loadError)); }
  }, []);

  useEffect(() => { void loadConversations(true); }, [loadConversations]);
  useEffect(() => { if (selectedId) void loadDetail(selectedId); else setDetail(null); }, [selectedId, loadDetail]);
  useEffect(() => subscribeToChatEvents((event) => {
    void loadConversations();
    if (event.conversationId === selectedId) void loadDetail(event.conversationId);
  }, setRealtimeConnected), [loadConversations, loadDetail, selectedId]);

  const activeConversation = useMemo(() => conversations.find((item) => item.id === selectedId) ?? detail, [conversations, detail, selectedId]);
  const refresh = () => { void loadConversations(true); if (selectedId) void loadDetail(selectedId); };
  const performAction = async (path: string, body?: Record<string, unknown>) => {
    if (!selectedId) return;
    setSaving(true);
    try {
      await apiFetch(path, { method: "POST", body: body ? JSON.stringify(body) : undefined });
      await Promise.all([loadConversations(), loadDetail(selectedId)]);
    } catch (actionError) { setError(errorMessage(actionError)); }
    finally { setSaving(false); }
  };
  const sendReply = async () => {
    const text = reply.trim();
    if (!text || !selectedId) return;
    setSaving(true);
    try {
      await apiFetch(`/chats/${selectedId}/messages`, { method: "POST", body: JSON.stringify({ text }) });
      setReply("");
      await Promise.all([loadConversations(), loadDetail(selectedId)]);
    } catch (sendError) { setError(errorMessage(sendError)); }
    finally { setSaving(false); }
  };

  return <AdminShell active="chats" contentClassName="chat-inbox-content">
    <section className="chat-inbox">
      <header className="chat-inbox-header"><div><h1><MessageCircle size={22} /> LINE Inbox</h1><p>รับและตอบแชทลูกค้าจาก LINE OA</p></div><div className="chat-header-actions"><span className={`chat-live ${realtimeConnected ? "online" : ""}`}><CircleDot size={14} /> {realtimeConnected ? "เชื่อมต่อสด" : "กำลังเชื่อมต่อ"}</span><button className="secondary-button" onClick={refresh} type="button"><RefreshCw size={15} /> รีเฟรช</button></div></header>
      {error && <div className="api-message error">{error}</div>}
      <div className="chat-workspace">
        <aside className="chat-list-panel"><div className="chat-filter"><button className={filter === "all" ? "selected" : ""} onClick={() => setFilter("all")}>ทั้งหมด</button><button className={filter === "new" ? "selected" : ""} onClick={() => setFilter("new")}>ใหม่</button><button className={filter === "mine" ? "selected" : ""} onClick={() => setFilter("mine")}>ของฉัน</button></div>{loading && <div className="api-message">กำลังโหลด Inbox...</div>}{!loading && conversations.length === 0 && <div className="chat-empty">ยังไม่มีข้อความจาก LINE OA</div>}<div className="chat-conversation-list">{conversations.map((conversation) => <button className={`chat-conversation ${conversation.id === selectedId ? "selected" : ""}`} key={conversation.id} onClick={() => setSelectedId(conversation.id)} type="button"><span className="chat-avatar">{conversation.lineContact.pictureUrl ? <img alt="" src={conversation.lineContact.pictureUrl} /> : displayName(conversation).charAt(0)}</span><span className="chat-conversation-copy"><strong>{displayName(conversation)}</strong><small>{conversation.lastMessagePreview || "ยังไม่มีข้อความ"}</small><em>{conversation.assignedUser?.fullName || statusLabels[conversation.status]}</em></span></button>)}</div></aside>
        <main className="chat-thread-panel">{!activeConversation || !detail ? <div className="chat-empty"><MessageCircle size={32} /><p>เลือกห้องสนทนาเพื่อดูข้อความ</p></div> : <><header className="chat-thread-header"><div><strong>{displayName(activeConversation)}</strong><small>{activeConversation.lineContact.customerName || activeConversation.lineContact.lineUserId}</small></div><div><span className={`chat-status status-${activeConversation.status.toLowerCase()}`}>{statusLabels[activeConversation.status]}</span>{activeConversation.status === "CLOSED" ? <button disabled={saving} onClick={() => void performAction(`/chats/${activeConversation.id}/reopen`)} type="button">เปิดเคส</button> : <><button disabled={saving} onClick={() => void performAction(`/chats/${activeConversation.id}/assign`)} type="button"><UserRound size={14} /> รับเคส</button><button disabled={saving} onClick={() => void performAction(`/chats/${activeConversation.id}/close`)} type="button"><CheckCircle2 size={14} /> ปิดเคส</button></>}</div></header><div className="chat-messages">{detail.messages.length === 0 && <div className="chat-empty">ยังไม่มีข้อความในห้องนี้</div>}{detail.messages.map((message) => <article className={`chat-bubble ${message.direction === "OUTBOUND" ? "outbound" : "inbound"}`} key={message.id}><small>{message.direction === "OUTBOUND" ? message.senderName || "พนักงาน" : "ลูกค้า"}</small><p>{message.textContent || `[${message.contentType}]`}</p><time>{new Date(message.sentAt).toLocaleString("th-TH")}</time></article>)}</div><form className="chat-composer" onSubmit={(event) => { event.preventDefault(); void sendReply(); }}><textarea disabled={saving || activeConversation.status === "CLOSED"} onChange={(event) => setReply(event.target.value)} placeholder={activeConversation.status === "CLOSED" ? "เปิดเคสก่อนจึงจะตอบได้" : "พิมพ์ข้อความตอบลูกค้า..."} value={reply} /><button disabled={saving || !reply.trim() || activeConversation.status === "CLOSED"} type="submit"><Send size={17} /> ส่ง</button></form></>}</main>
        <aside className="chat-details-panel">{activeConversation ? <><h2>ข้อมูลการดูแล</h2><dl><dt>สถานะ</dt><dd>{statusLabels[activeConversation.status]}</dd><dt>ผู้รับผิดชอบ</dt><dd>{activeConversation.assignedUser?.fullName || "ยังไม่มี"}</dd><dt>บอต</dt><dd>{activeConversation.botMode === "PAUSED" ? "พักการตอบ" : "พร้อมใช้งาน"}</dd><dt>ลูกค้าในระบบ</dt><dd>{activeConversation.lineContact.customerName || "ยังไม่เชื่อม"}</dd></dl><p className="chat-phase-note"><XCircle size={15} /> ข้อความตอบจะถูกบันทึกก่อน และจะส่ง LINE จริงใน Phase 5</p></> : <div className="chat-empty">ไม่มีข้อมูล</div>}</aside>
      </div>
    </section>
  </AdminShell>;
}
