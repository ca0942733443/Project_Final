import type { Response } from "express";

export type ChatEvent = {
  type: "conversation.updated" | "message.created";
  conversationId: number;
  at: string;
};

const subscribers = new Set<Response>();

function writeEvent(response: Response, event: ChatEvent) {
  response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
}

export function publishChatEvent(type: ChatEvent["type"], conversationId: number) {
  const event: ChatEvent = { type, conversationId, at: new Date().toISOString() };
  for (const response of subscribers) writeEvent(response, event);
}

export function openChatEventStream(response: Response) {
  response.status(200);
  response.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
  });
  response.flushHeaders();
  response.write(": connected\n\n");
  subscribers.add(response);
  const heartbeat = setInterval(() => response.write(": heartbeat\n\n"), 25_000);
  response.on("close", () => {
    clearInterval(heartbeat);
    subscribers.delete(response);
  });
}
