import { wait } from "../schedule/once.ts";

type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export async function fetchWithRetry(
  fetchImpl: FetchLike,
  url: string,
  init: RequestInit,
  maxRetries = 0,
  retryDelayMs = 500,
  signal?: AbortSignal,
): Promise<Response> {
  let attempt = 0;
  while (true) {
    signal?.throwIfAborted();
    try {
      const response = await fetchImpl(url, init);
      const retriable = response.status === 429 || response.status >= 500;
      if (!retriable || attempt >= maxRetries) {
        return response;
      }
      await response.body?.cancel().catch(() => undefined);
    } catch (error) {
      if (attempt >= maxRetries || signal?.aborted) {
        throw error;
      }
    }
    await wait(retryDelayMs * 2 ** attempt, signal ?? new AbortController().signal);
    attempt += 1;
  }
}
