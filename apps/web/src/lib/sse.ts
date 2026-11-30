import { API_BASE_URL, getOrCreateDeviceFingerprint, getStoredTokens } from './api';

export interface RealtimeStreamEvent {
  type: 'balance.updated' | 'transfer.completed' | 'alert.raised' | string;
  data: Record<string, unknown>;
}

/**
 * Connects to NestJS SSE stream via fetch() with Bearer header so tokens never appear in URLs.
 */
export function subscribeRealtimeStream(
  onEvent: (event: RealtimeStreamEvent) => void,
  onStatusChange?: (connected: boolean) => void,
): () => void {
  let stopped = false;
  let controller: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const connect = async () => {
    if (stopped) return;
    const { accessToken } = getStoredTokens();
    if (!accessToken) {
      onStatusChange?.(false);
      return;
    }

    controller = new AbortController();
    try {
      const response = await fetch(`${API_BASE_URL}/events/stream`, {
        method: 'GET',
        headers: {
          Accept: 'text/event-stream',
          Authorization: `Bearer ${accessToken}`,
          'x-device-fingerprint': getOrCreateDeviceFingerprint(),
        },
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        onStatusChange?.(false);
        if (!stopped && response.status !== 401) {
          retryTimer = setTimeout(() => void connect(), 4_000);
        }
        return;
      }

      onStatusChange?.(true);
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!stopped) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = frames.pop() ?? '';

        for (const frame of frames) {
          let eventType = 'message';
          const dataLines: string[] = [];

          for (const line of frame.split(/\r?\n/)) {
            if (line.startsWith('event:')) {
              eventType = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trim());
            }
          }

          if (dataLines.length === 0) continue;
          const rawData = dataLines.join('\n');
          try {
            const parsed = JSON.parse(rawData) as Record<string, unknown>;
            const resolvedType =
              typeof parsed.event === 'string' && eventType === 'message'
                ? parsed.event
                : eventType;
            onEvent({ type: resolvedType, data: parsed });
          } catch {
            // Ignore heartbeat or non-JSON keepalive comments
          }
        }
      }
    } catch {
      if (!stopped) {
        onStatusChange?.(false);
        retryTimer = setTimeout(() => void connect(), 4_000);
      }
    }
  };

  void connect();

  return () => {
    stopped = true;
    onStatusChange?.(false);
    if (retryTimer) clearTimeout(retryTimer);
    controller?.abort();
  };
}
