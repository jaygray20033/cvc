import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';

import { useRealtimeSubscription } from '@/lib/realtime';

// Every tab receives its own invalidation signal. Counts always come from the server.
export function useInboxSync(view: 'storefront' | 'support', enabled = true) {
  const client = useQueryClient();
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const refresh = useCallback(() => {
    if (!enabled || !navigator.onLine || timer.current) return;
    timer.current = setTimeout(() => {
      timer.current = undefined;
      const keys =
        view === 'storefront'
          ? ['message-counts', 'conversations']
          : ['support-tickets', 'support-ticket-detail'];
      for (const key of keys) {
        void client.invalidateQueries({ queryKey: ['shared', key], refetchType: 'active' });
      }
    }, 80);
  }, [client, enabled, view]);
  useRealtimeSubscription({
    enabled,
    onReady: refresh,
    onEvent: (event, payload) => {
      if (event === 'inbox.changed' && (view === 'storefront' || payload.channel === 'support'))
        refresh();
    },
  });
  useEffect(() => {
    if (!enabled) return;
    const onVisible = () => {
      if (!document.hidden) refresh();
    };
    window.addEventListener('online', refresh);
    window.addEventListener('pageshow', refresh);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(timer.current);
      timer.current = undefined;
      window.removeEventListener('online', refresh);
      window.removeEventListener('pageshow', refresh);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled, refresh]);
}
