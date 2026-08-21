export type SseHandler = (payload: unknown) => void;

export async function readSseJson(body: ReadableStream<Uint8Array>, onEvent: SseHandler): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let eventData: string[] = [];

  const flush = (): void => {
    if (eventData.length === 0) {
      return;
    }
    const payload = eventData.join("\n").trim();
    eventData = [];
    if (payload.length === 0 || payload === "[DONE]") {
      return;
    }
    try {
      onEvent(JSON.parse(payload) as unknown);
    } catch {
      // ignore malformed chunks
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (line.length === 0) {
        flush();
        continue;
      }
      const trimmed = line.trim();
      if (trimmed.startsWith("data:")) {
        eventData.push(trimmed.slice(5).trim());
      }
    }
  }
  flush();
}
