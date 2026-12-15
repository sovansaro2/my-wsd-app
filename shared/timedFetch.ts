// Both Supabase transports use this deadline, including response body reads.
export function createTimedSupabaseFetch(
  timeoutMs = 10000,
  transport: typeof fetch = fetch,
): typeof fetch {
  return async (input, init) => {
    const upstream = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (upstream?.aborted) abort();
    upstream?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, timeoutMs);
    const { signal } = controller;
    try {
      signal.throwIfAborted();
      const result = await Promise.race([
        transport(input, { ...init, signal }),
        new Promise<never>((_, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
        ),
      ]);
      if (!result.body) {
        clearTimeout(timer);
        upstream?.removeEventListener('abort', abort);
        return result;
      }
      // Preserve streaming for storage downloads and cancel stalled bodies even after headers.
      const reader = result.body.getReader();
      const cleanup = () => {
        clearTimeout(timer);
        upstream?.removeEventListener('abort', abort);
      };
      const body = new ReadableStream({
        start(stream) {
          signal.addEventListener(
            'abort',
            () => {
              stream.error(signal.reason);
              void reader.cancel().catch(() => {});
              cleanup();
            },
            { once: true },
          );
        },
        async pull(stream) {
          try {
            const chunk = await reader.read();
            if (chunk.done) {
              cleanup();
              stream.close();
            } else stream.enqueue(chunk.value);
          } catch (e) {
            cleanup();
            stream.error(e);
          }
        },
        cancel(reason) {
          cleanup();
          return reader.cancel(reason);
        },
      });
      return new Response(body, result);
    } catch (error) {
      clearTimeout(timer);
      upstream?.removeEventListener('abort', abort);
      throw error;
    }
  };
}
