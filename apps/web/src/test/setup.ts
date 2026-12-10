import '@testing-library/jest-dom/vitest';

import { cleanup, configure } from '@testing-library/react';
import { afterEach } from 'vitest';

configure({ asyncUtilTimeout: 5000 });

// In-memory BroadcastChannel polyfill for jsdom (avoids Node worker_threads Event/MessageEvent mismatch).
const channelRegistry = new Map<string, Set<MockBroadcastChannel>>();

class MockBroadcastChannel {
  readonly name: string;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  private closed = false;

  constructor(name: string) {
    this.name = name;
    if (!channelRegistry.has(name)) {
      channelRegistry.set(name, new Set());
    }
    channelRegistry.get(name)!.add(this);
  }

  postMessage(data: unknown): void {
    if (this.closed) return;
    const peers = channelRegistry.get(this.name);
    if (!peers) return;
    for (const peer of peers) {
      if (peer !== this && !peer.closed && peer.onmessage) {
        peer.onmessage({ data });
      }
    }
  }

  close(): void {
    this.closed = true;
    channelRegistry.get(this.name)?.delete(this);
  }
}

Object.defineProperty(globalThis, 'BroadcastChannel', {
  writable: true,
  configurable: true,
  value: MockBroadcastChannel,
});

afterEach(() => {
  cleanup();
  channelRegistry.clear();
});

if (typeof window !== 'undefined' && !window.matchMedia) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
}

// jsdom does not implement window.scrollTo (used when navigating between public pages).
if (typeof window !== 'undefined') {
  Object.defineProperty(window, 'scrollTo', { writable: true, value: () => undefined });
}
