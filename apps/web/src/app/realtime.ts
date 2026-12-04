import { io, type Socket } from 'socket.io-client';

import { sessionStore } from '@/features/auth/session-store';
import { runtimeConfig } from '@/runtime-config';

let socketInstance: Socket | null = null;

/**
 * F1 — Shared Socket.IO client wired to backend `/ws` gateway with JWT handshake.
 */
export function getRealtimeSocket(): Socket | null {
  const token = sessionStore.getAccessToken();
  if (!token || typeof window === 'undefined') return null;

  if (!socketInstance) {
    const baseUrl = runtimeConfig.wsUrl || window.location.origin;
    socketInstance = io(baseUrl, {
      path: '/ws',
      transports: ['websocket', 'polling'],
      autoConnect: true,
      auth: { token },
    });
  } else if (!socketInstance.connected) {
    socketInstance.auth = { token };
    socketInstance.connect();
  }
  return socketInstance;
}

export function disconnectRealtimeSocket(): void {
  if (socketInstance) {
    socketInstance.disconnect();
    socketInstance = null;
  }
}
