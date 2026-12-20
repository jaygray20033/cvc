// F6 — Secure token & multi-tab session coordinator.
// - Access token stays strictly in memory (never written to web storage).
// - Refresh token stays in sessionStorage for tab reload recovery and is cleared
//   across EVERY open tab via BroadcastChannel('cvc-auth-sync') on logout.
// - No business data or tokens are ever stored in localStorage (CLAUDE.md).

export type AuthSyncEvent =
  | { type: 'LOGOUT' }
  | { type: 'ROLE_SWITCHED'; activeRole: string }
  | { type: 'SESSION_REFRESHED'; scope: string; refreshToken: string };

type Listener = () => void;

const REFRESH_STORAGE_KEY = 'cvc.session.refresh';
const SCOPE_KEY = 'cvc.session.scope';
const CHANNEL_NAME = 'cvc-auth-sync';

let memoryAccessToken: string | null = null;
const listeners = new Set<Listener>();
let channel: BroadcastChannel | null = null;

function notify(): void {
  for (const fn of listeners) {
    fn();
  }
}

function ensureChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
    return null;
  }
  if (!channel) {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = (event: MessageEvent<AuthSyncEvent>) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'LOGOUT') {
        memoryAccessToken = null;
        try {
          window.sessionStorage.removeItem(REFRESH_STORAGE_KEY);
          window.sessionStorage.removeItem(SCOPE_KEY);
        } catch {
          // Ignore storage errors.
        }
        notify();
      } else if (msg.type === 'SESSION_REFRESHED') {
        try {
          // Only a tab cloned from this login may adopt a rotated token.
          if (!msg.scope || msg.scope !== window.sessionStorage.getItem(SCOPE_KEY)) return;
          window.sessionStorage.setItem(REFRESH_STORAGE_KEY, msg.refreshToken);
        } catch {
          // Ignore storage errors.
        }
        notify();
      } else if (msg.type === 'ROLE_SWITCHED') {
        // Other tabs clear stale accessToken so next request refreshes into the new role.
        memoryAccessToken = null;
        notify();
      }
    };
  }
  return channel;
}

export const sessionStore = {
  getAccessToken(): string | null {
    return memoryAccessToken;
  },

  setAccessToken(token: string | null): void {
    memoryAccessToken = token;
    notify();
  },

  getRefreshToken(): string | null {
    if (typeof window === 'undefined') return null;
    try {
      return window.sessionStorage.getItem(REFRESH_STORAGE_KEY);
    } catch {
      return null;
    }
  },

  setTokens(accessToken: string, refreshToken?: string | null, rotating = false): void {
    memoryAccessToken = accessToken;
    if (typeof window !== 'undefined') {
      try {
        if (!rotating) window.sessionStorage.removeItem(SCOPE_KEY);
        if (refreshToken) {
          window.sessionStorage.setItem(REFRESH_STORAGE_KEY, refreshToken);
          const scope = window.sessionStorage.getItem(SCOPE_KEY) ?? crypto.randomUUID();
          window.sessionStorage.setItem(SCOPE_KEY, scope);
          if (rotating)
            ensureChannel()?.postMessage({
              type: 'SESSION_REFRESHED',
              scope,
              refreshToken,
            } satisfies AuthSyncEvent);
        } else {
          window.sessionStorage.removeItem(REFRESH_STORAGE_KEY);
        }
      } catch {
        // Ignore storage errors.
      }
    }
    notify();
  },

  broadcastRoleSwitch(activeRole: string, newAccessToken: string): void {
    memoryAccessToken = newAccessToken;
    ensureChannel()?.postMessage({
      type: 'ROLE_SWITCHED',
      activeRole,
    } satisfies AuthSyncEvent);
    notify();
  },

  clearAllTabs(): void {
    memoryAccessToken = null;
    if (typeof window !== 'undefined') {
      try {
        window.sessionStorage.removeItem(REFRESH_STORAGE_KEY);
        window.sessionStorage.removeItem(SCOPE_KEY);
      } catch {
        // Ignore storage errors.
      }
    }
    ensureChannel()?.postMessage({ type: 'LOGOUT' } satisfies AuthSyncEvent);
    notify();
  },

  subscribe(listener: Listener): () => void {
    ensureChannel();
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
