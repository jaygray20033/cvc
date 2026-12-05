import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type ReactNode, useEffect, useState } from 'react';

import { ToastProvider } from '@/components/ui';
import { AuthProvider } from '@/features/auth/AuthContext';
import { AppErrorBoundary } from '@/features/errors/ErrorPages';
import { ApiClientError, apiRequest } from '@/lib/api-client';
import { initTelemetryAndAnalyticsLifecycle, registerTelemetryTransport } from '@/lib/telemetry';

export function createAppQueryClient(): QueryClient {
  return new QueryClient({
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
