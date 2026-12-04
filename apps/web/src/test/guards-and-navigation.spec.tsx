import '@/lib/i18n';

import { Role } from '@cvc/shared';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RequireAuth, RequireKyc, RequireRole } from '@/app/guards';
import { getRoleNavItems } from '@/components/layout/role-nav';
import { AuthProvider } from '@/features/auth/AuthContext';
import { sessionStore } from '@/features/auth/session-store';

describe('Role navigation & route protection guards (F5, F6, F7)', () => {
  afterEach(() => {
    sessionStore.clearAllTabs();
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
