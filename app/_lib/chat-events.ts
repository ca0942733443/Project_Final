import { API_URL } from "./api";

export type ChatEvent = {
  type: "conversation.updated" | "message.created";
  conversationId: number;
  at: string;
};

export function subscribeToChatEvents(onEvent: (event: ChatEvent) => void, onConnectionChange: (connected: boolean) => void) {
  const controller = new AbortController();

  void (async () => {
    try {
      const token = window.sessionStorage.getItem("authToken");
      const response = await fetch(`${API_URL}/chats/events`, {
        cache: "no-store",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        signal: controller.signal,
      });
      if (!response.ok || !response.body) throw new Error("ไม่สามารถเชื่อมต่อการแจ้งเตือนแชทได้");
      onConnectionChange(true);
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (!controller.signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() ?? "";
        for (const rawEvent of events) {
          const dataLine = rawEvent.split("\n").find((line) => line.startsWith("data: "));
          if (!dataLine) continue;
          try { onEvent(JSON.parse(dataLine.slice(6)) as ChatEvent); } catch { /* Ignore malformed stream events. */ }
        }
      }
    } catch (error) {
      if (!controller.signal.aborted) console.warn("Chat event stream disconnected", error);
    } finally {
      if (!controller.signal.aborted) onConnectionChange(false);
    }
  })();

  return () => controller.abort();
}
