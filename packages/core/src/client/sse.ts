export type SseHandler = (payload: unknown) => void;

export async function readSseJson(body: ReadableStream<Uint8Array>, onEvent: SseHandler): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const data: string[] = [];

  function line(raw: string): boolean {
    const value = raw.trim();
    if (value.startsWith("data:")) data.push(value.slice(5).trim());
    if (value || !data.length) return false;
    const payload = data.join("\n");
    data.length = 0;
    if (payload === "[DONE]") return true;
    let parsed: unknown;
    try {
      parsed = JSON.parse(payload);
    } catch {
      return false;
    }
    onEvent(parsed);
    return false;
  }

  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let start = 0;
      for (let end = buffer.indexOf("\n"); end !== -1; end = buffer.indexOf("\n", start)) {
        if (line(buffer.slice(start, end))) {
          void reader.cancel().catch(() => undefined);
          return;
        }
        start = end + 1;
      }
      buffer = buffer.slice(start);
      if (done) {
        line(buffer);
        line("");
        return;
      }
    }
  } finally {
    reader.releaseLock();
  }
}
