import { useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';

import { sessionStore } from '@/features/auth/session-store';
import { runtimeConfig } from '@/runtime-config';

export type RealtimeEventName =
  | 'notification.new'
  | 'notification.read'
  | 'message.new'
  | 'message.read'
  | 'message.translated'
  | 'order.status'
  | 'order.production'
  | 'sample.status'
  | 'payment.status'
  | 'shipment.status'
  | 'claim.status'
  | 'sourcing.clarification';

const ALL_EVENTS: readonly RealtimeEventName[] = [
  'notification.new',
  'notification.read',
  'message.new',
  'message.read',
  'message.translated',
  'order.status',
  'order.production',
  'sample.status',
  'payment.status',
  'shipment.status',
  'claim.status',
  'sourcing.clarification',
];

let sharedSocket: Socket | null = null;
let sharedToken: string | null = null;

export function resolveWsOrigin(): string | undefined {
  if (runtimeConfig.wsUrl?.trim()) return runtimeConfig.wsUrl.trim();
  if (runtimeConfig.apiUrl?.trim()) return runtimeConfig.apiUrl.trim();
  return undefined;
}

export function getOrCreateRealtimeSocket(): Socket | null {
  const token = sessionStore.getAccessToken();
  if (!token) return null;

  if (sharedSocket && sharedToken === token) {
    return sharedSocket;
  }

  if (sharedSocket) {
    sharedSocket.disconnect();
    sharedSocket = null;
  }

  const origin = resolveWsOrigin();
  sharedToken = token;
  sharedSocket = origin
    ? io(origin, {
        path: '/ws',
        auth: { token },
        reconnection: true,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 5000,
      })
    : io({
        path: '/ws',
        auth: { token },
        reconnection: true,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 5000,
      });

  return sharedSocket;
}

export function resetRealtimeSocketForTests(): void {
  if (sharedSocket) {
    sharedSocket.disconnect();
    sharedSocket = null;
  }
  sharedToken = null;
}

/**
 * Connects to `/ws`, joins `dealRoom:<dealRoomId>` (and re-joins automatically upon reconnect),
 * and invokes `onEvent` whenever any domain realtime event arrives.
 */
export function useRealtimeSubscription(options: {
  dealRoomId?: string | null;
  enabled?: boolean;
  onEvent?: (event: RealtimeEventName, payload: Record<string, unknown>) => void;
}) {
  const { dealRoomId, enabled = true, onEvent } = options;
  const callbackRef = useRef(onEvent);
  callbackRef.current = onEvent;

  const [connected, setConnected] = useState<boolean>(false);

  useEffect(() => {
    if (!enabled) return undefined;
    const socket = getOrCreateRealtimeSocket();
    if (!socket) return undefined;

    const joinRoomIfNeeded = () => {
      setConnected(socket.connected);
      if (dealRoomId) {
        socket.emit('room:join', { room: `dealRoom:${dealRoomId}` });
      }
    };

    const handleConnect = () => {
      setConnected(true);
      joinRoomIfNeeded();
    };

    const handleDisconnect = () => {
      setConnected(false);
    };

    const listeners = ALL_EVENTS.map((eventName) => {
      const handler = (payload: Record<string, unknown>) => {
        callbackRef.current?.(eventName, payload ?? {});
      };
      socket.on(eventName, handler);
      return { eventName, handler };
    });

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);

    if (socket.connected) {
      joinRoomIfNeeded();
    }

    return () => {
      if (dealRoomId && socket.connected) {
        socket.emit('room:leave', { room: `dealRoom:${dealRoomId}` });
      }
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      for (const { eventName, handler } of listeners) {
        socket.off(eventName, handler);
      }
    };
  }, [dealRoomId, enabled]);

  return { connected };
}
