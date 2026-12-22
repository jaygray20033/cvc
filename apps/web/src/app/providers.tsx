import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type ReactNode, useEffect, useState } from 'react';

import { ToastProvider } from '@/components/ui';
import { AuthProvider } from '@/features/auth/AuthContext';
import { AppErrorBoundary } from '@/features/errors/ErrorPages';
import { ApiClientError, apiRequest } from '@/lib/api-client';
import { initTelemetryAndAnalyticsLifecycle, registerTelemetryTransport } from '@/lib/telemetry';

type CatalogResult = {
  translation?: { pending: boolean };
  previewProducts?: CatalogResult[];
  items?: CatalogResult[];
};
function pending(item?: CatalogResult): boolean {
  return !!(
    item?.translation?.pending ||
    item?.previewProducts?.some(pending) ||
    item?.items?.some(pending)
  );
}

export function createAppQueryClient(): QueryClient {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        // F58 — Sensible TanStack Query cache & GC windows to avoid redundant refetches
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        retry: (failureCount, error) => {
          if (error instanceof ApiClientError) {
            if (error.status >= 400 && error.status < 500) return false;
          }
          return failureCount < 1;
        },
        refetchOnWindowFocus: false,
      },
    },
  });
  for (const key of ['product', 'products', 'stores', 'store-detail', 'store-products']) {
    client.setQueryDefaults(['public', key], {
      refetchInterval: ({ state, queryKey }) => {
        if (
          !String(queryKey[2]).startsWith('vi') ||
          state.status !== 'success' ||
          state.dataUpdateCount >= 24 ||
          !pending(state.data as CatalogResult | undefined)
        )
          return false;
        return state.dataUpdateCount <= 6 ? 10000 : 30000;
      },
    });
  }
  return client;
}

export function AppProviders({ children }: { children: ReactNode }) {
  const [queryClient] = useState(createAppQueryClient);

  useEffect(() => {
    registerTelemetryTransport(async (payload) => {
      await apiRequest('/api/v1/public/client-errors', {
        method: 'POST',
        body: payload,
        skipAuth: true,
        retries: 0,
      });
    });
    initTelemetryAndAnalyticsLifecycle();
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ToastProvider>
          <AppErrorBoundary>{children}</AppErrorBoundary>
        </ToastProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}
