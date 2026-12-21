import '@/lib/i18n';

import { Role } from '@cvc/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render as renderView, screen } from '@testing-library/react';
import { type ReactElement, StrictMode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RequireAuth, RequireKyc, RequireRole } from '@/app/guards';
import { getRoleNavItems } from '@/components/layout/role-nav';
import { AuthProvider } from '@/features/auth/AuthContext';
import { sessionStore } from '@/features/auth/session-store';

function render(view: ReactElement) {
  return renderView(<QueryClientProvider client={new QueryClient()}>{view}</QueryClientProvider>);
}

describe('Role navigation & route protection guards (F5, F6, F7)', () => {
  afterEach(() => {
    sessionStore.clearAllTabs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('F5: maps each of the 7 roles to its exact allowed menu without demo items', () => {
    for (const role of Object.values(Role)) {
      const items = getRoleNavItems(role);
      expect(items.length).toBeGreaterThanOrEqual(5);
      expect(items.some((i) => i.key === 'settings' || i.key === 'scenarios')).toBe(false);
    }
    expect(getRoleNavItems(Role.Retailer).some((i) => i.key === 'pos')).toBe(true);
    expect(getRoleNavItems(Role.Buyer).some((i) => i.key === 'pos')).toBe(false);
    expect(getRoleNavItems(Role.Inspector).some((i) => i.key === 'inspection')).toBe(true);
  });

  it('F7: redirects unauthenticated visitors on protected URLs to /login?next=...', async () => {
    render(
      <MemoryRouter initialEntries={['/app/buyer/overview']}>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<div data-testid="login-screen">Login</div>} />
            <Route
              path="/app/buyer/overview"
              element={
                <RequireAuth>
                  <div>Secret</div>
                </RequireAuth>
              }
            />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('login-screen')).toBeInTheDocument();
  });

  it.each(['me', 'auth/refresh'])(
    'J7.9 keeps the current route during a 429 on %s',
    async (path) => {
      vi.useFakeTimers();
      try {
        sessionStore.setTokens(path === 'me' ? 'access' : '', 'original');
        let hits = 0;
        const clear = vi.spyOn(sessionStore, 'clearAllTabs');
        vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.endsWith('/api/v1/' + path) && ++hits === 1)
            return new Response('Busy', { status: 429, headers: { 'Retry-After': '2' } });
          if (url.endsWith('/auth/refresh'))
            return Response.json({ accessToken: 'fresh', refreshToken: 'rotated' });
          if (url.endsWith('/me'))
            return Response.json({ id: 'one', roles: ['buyer'], activeRole: 'buyer' });
          return Response.json([]);
        });
        await act(async () => {
          render(
            <MemoryRouter initialEntries={['/app/buyer/orders/one']}>
              <AuthProvider>
                <Routes>
                  <Route path="/login" element={<div>Login</div>} />
                  <Route path="/app/buyer/orders/:id" element={<RequireAuth>Order</RequireAuth>} />
                </Routes>
              </AuthProvider>
            </MemoryRouter>,
          );
        });
        expect(clear).not.toHaveBeenCalled();
        expect(sessionStore.getRefreshToken()).toBe('original');
        expect(screen.queryByText('Login')).not.toBeInTheDocument();
        expect(screen.queryByText('Order')).not.toBeInTheDocument();
        expect(screen.getByRole('status')).toHaveTextContent('2');
        await act(async () => vi.advanceTimersByTimeAsync(1999));
        expect(hits).toBe(1);
        await act(async () => vi.advanceTimersByTimeAsync(1));
        expect(screen.getByText('Order')).toBeInTheDocument();
        expect(hits).toBe(2);
        expect(clear).not.toHaveBeenCalled();
        expect(sessionStore.getRefreshToken()).toBe(path === 'me' ? 'original' : 'rotated');
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('J7.9 cancels a delayed identity retry on logout in another tab', async () => {
    vi.useFakeTimers();
    try {
      sessionStore.setTokens('access', 'original');
      const request = vi.fn(async () => new Response(null, { status: 429 }));
      vi.stubGlobal('fetch', request);
      await act(async () => {
        render(
          <MemoryRouter>
            <AuthProvider>Page</AuthProvider>
          </MemoryRouter>,
        );
      });
      expect(screen.getByRole('status')).toHaveTextContent('60');
      await act(async () => sessionStore.clearAllTabs());
      await act(async () => vi.advanceTimersByTimeAsync(61000));
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
      expect(request).toHaveBeenCalledTimes(1);
      expect(sessionStore.getRefreshToken()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('J2.1: waits for the active session before opening a supplier room on reload', async () => {
    sessionStore.setTokens('valid-token', 'refresh-token-123456789012345');
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    let loads = 0;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      if (!String(input).endsWith('/api/v1/me')) return Response.json([]);
      if (++loads > 1) await pending;
      return Response.json({ id: 'supplier-1', roles: ['supplier'], activeRole: 'supplier' });
    });
    await act(async () => {
      render(
        <StrictMode>
          <MemoryRouter initialEntries={['/app/supplier/orders/one']}>
            <AuthProvider>
              <Routes>
                <Route path="/login" element={<div>Login</div>} />
                <Route
                  path="/app/supplier/orders/:id"
                  element={
                    <RequireRole allow={[Role.Supplier]}>
                      <div>Supplier room</div>
                    </RequireRole>
                  }
                />
              </Routes>
            </AuthProvider>
          </MemoryRouter>
        </StrictMode>,
      );
    });
    expect(screen.queryByText('Login')).not.toBeInTheDocument();
    await act(async () => finish());
    expect(await screen.findByText('Supplier room')).toBeInTheDocument();
  });

  it('F7: blocks unauthorized role access with 403 Forbidden screen and enforces KYC levels', async () => {
    sessionStore.setTokens('valid-token', 'refresh-token-123456789012345');

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/me')) {
        return new Response(
          JSON.stringify({
            id: 'user-buyer-1',
            email: 'buyer@cvc.vn',
            status: 'ACTIVE',
            emailVerifiedAt: new Date().toISOString(),
            roles: ['buyer'],
            activeRole: 'buyer',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/v1/me/kyc')) {
        return new Response(JSON.stringify([{ status: 'PENDING' }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v1/me/bank-accounts')) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    // 1) Buyer opening /admin/overview receives 403 Forbidden
    const { unmount } = render(
      <MemoryRouter initialEntries={['/admin/overview']}>
        <AuthProvider>
          <Routes>
            <Route
              path="/admin/overview"
              element={
                <RequireRole allow={[Role.Admin]}>
                  <div>Admin Only</div>
                </RequireRole>
              }
            />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText(/403/)).toBeInTheDocument();
    unmount();

    // 2) Buyer with PENDING KYC opening a RequireKyc route sees KYC prompt CTA
    render(
      <MemoryRouter initialEntries={['/app/buyer/sign']}>
        <AuthProvider>
          <Routes>
            <Route
              path="/app/buyer/sign"
              element={
                <RequireKyc level="BASIC">
                  <div>Contract Sign</div>
                </RequireKyc>
              }
            />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    );

    const kycLink = await screen.findByRole('link');
    expect(kycLink).toHaveAttribute('href', '/app/account/kyc');
  });
});
