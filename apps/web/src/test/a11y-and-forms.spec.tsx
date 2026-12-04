import '@/lib/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import type { ReactElement } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AuthLayout } from '@/components/layout/AuthLayout';
import { PublicLayout } from '@/components/layout/PublicLayout';
import { ToastProvider } from '@/components/ui';
import KycPage from '@/features/account/pages/KycPage';
import { AuthProvider } from '@/features/auth/AuthContext';
import LoginPage from '@/features/auth/pages/LoginPage';
import RegisterPage from '@/features/auth/pages/RegisterPage';
import { sessionStore } from '@/features/auth/session-store';
import PosTerminalPage from '@/features/pos/PosTerminalPage';
import PublicLandingPage from '@/features/public/PublicLandingPage';
import StyleGuidePage from '@/features/styleguide/StyleGuidePage';

function renderWithShell(ui: ReactElement, initialEntry = '/') {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <QueryClientProvider client={qc}>
        <AuthProvider>
          <ToastProvider>{ui}</ToastProvider>
        </AuthProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

async function assertNoSeriousAxeViolations(container: HTMLElement) {
  const results = await axe.run(container, {
    rules: {
      // jsdom does not compute layout/canvas pixel colors; all semantic ARIA, labels,
      // roles, headings,landmarks, and keyboard focusability rules run in full.
      'color-contrast': { enabled: false },
    },
  });
  const seriousOrCritical = results.violations.filter(
    (v) => v.impact === 'critical' || v.impact === 'serious',
  );
  expect(seriousOrCritical).toEqual([]);
}

describe('Accessibility (axe-core), Keyboard ARIA & Auth/KYC Forms (F3, F6, F11)', () => {
  afterEach(() => {
    sessionStore.clearAllTabs();
    vi.restoreAllMocks();
  });

  it('F11 + F13: PublicLayout + PublicLandingPage passes axe-core with zero serious violations', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ items: [], page: 1, limit: 4, total: 0 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
      ),
    );
    const { container } = renderWithShell(
      <Routes>
        <Route element={<PublicLayout />}>
          <Route index element={<PublicLandingPage />} />
        </Route>
      </Routes>,
    );

    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    await assertNoSeriousAxeViolations(container);
  });

  it('F6 + F11: LoginPage & RegisterPage pass axe-core, support keyboard tab roving, and validate terms consent', async () => {
    const user = userEvent.setup();
    const { container, unmount } = renderWithShell(
      <Routes>
        <Route element={<AuthLayout />}>
          <Route path="/login" element={<LoginPage />} />
        </Route>
      </Routes>,
      '/login',
    );

    const tabs = await screen.findAllByRole('tab');
    expect(tabs).toHaveLength(2);
    tabs[0]?.focus();
    await user.keyboard('{ArrowRight}');
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');

    await assertNoSeriousAxeViolations(container);
    unmount();

    const regRender = renderWithShell(
      <Routes>
        <Route element={<AuthLayout />}>
          <Route path="/register" element={<RegisterPage />} />
        </Route>
      </Routes>,
      '/register',
    );

    await assertNoSeriousAxeViolations(regRender.container);

    // Submitting without checking terms triggers accessible role="alert" error
    const submitBtn = screen.getByRole('button', {
      name: /Đăng ký tài khoản|Create account|创建账户/i,
    });
    await user.click(submitBtn);
    expect((await screen.findAllByRole('alert')).length).toBeGreaterThan(0);
  });

  it('F3 + F6 + F10 + F11: KycPage, PosTerminalPage, and StyleGuidePage pass axe-core without serious violations', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/v1/me/kyc/sla')) {
          return new Response(JSON.stringify({ slaHours: 24, provider: 'manual' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    );

    const kycView = renderWithShell(<KycPage />);
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    await assertNoSeriousAxeViolations(kycView.container);
    kycView.unmount();

    const posView = renderWithShell(<PosTerminalPage />);
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    await assertNoSeriousAxeViolations(posView.container);
    posView.unmount();

    const sgView = renderWithShell(<StyleGuidePage />);
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    await assertNoSeriousAxeViolations(sgView.container);
  });
});
