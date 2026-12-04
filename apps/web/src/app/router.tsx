import { Role } from '@cvc/shared';
import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';

import { RequireAuth, RequireRole } from '@/app/guards';
import { AppLayout } from '@/components/layout/AppLayout';
import { AuthLayout } from '@/components/layout/AuthLayout';
import { PublicLayout } from '@/components/layout/PublicLayout';
import { roleHomePath } from '@/components/layout/role-nav';
import { PageSkeleton } from '@/components/ui';
import { useAuth } from '@/features/auth/AuthContext';
import {
  ForbiddenPage,
  MaintenancePage,
  NotFoundPage,
  OfflinePage,
  ServerErrorPage,
} from '@/features/errors/ErrorPages';

const PublicLandingPage = lazy(() => import('@/features/public/PublicLandingPage'));
const LoginPage = lazy(() => import('@/features/auth/pages/LoginPage'));
const RegisterPage = lazy(() => import('@/features/auth/pages/RegisterPage'));
const VerifyEmailPage = lazy(() => import('@/features/auth/pages/VerifyEmailPage'));
const ForgotPasswordPage = lazy(() => import('@/features/auth/pages/ForgotPasswordPage'));
const ResetPasswordPage = lazy(() => import('@/features/auth/pages/ResetPasswordPage'));
const ProfileAndBankPage = lazy(() => import('@/features/account/pages/ProfileAndBankPage'));
const KycPage = lazy(() => import('@/features/account/pages/KycPage'));
const SecurityAndSessionsPage = lazy(
  () => import('@/features/account/pages/SecurityAndSessionsPage'),
);
const PosTerminalPage = lazy(() => import('@/features/pos/PosTerminalPage'));
const WorkspaceSectionPage = lazy(() => import('@/features/workspace/WorkspaceSectionPage'));
const StyleGuidePage = lazy(() => import('@/features/styleguide/StyleGuidePage'));

function AppIndexRedirect() {
  const { activeRole } = useAuth();
  return <Navigate to={roleHomePath(activeRole)} replace />;
}

export function AppRouter() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Routes>
        {/* Public shell */}
        <Route element={<PublicLayout />}>
          <Route index element={<PublicLandingPage />} />
          <Route path="market" element={<WorkspaceSectionPage titleKey="nav.market" />} />
          <Route path="campaigns" element={<WorkspaceSectionPage titleKey="nav.campaigns" />} />
          <Route
            path="consignment"
            element={<WorkspaceSectionPage titleKey="nav.retailCatalog" />}
          />
          <Route path="_styleguide" element={<StyleGuidePage />} />
          <Route path="403" element={<ForbiddenPage />} />
          <Route path="500" element={<ServerErrorPage />} />
          <Route path="offline" element={<OfflinePage />} />
          <Route path="maintenance" element={<MaintenancePage />} />
        </Route>

        {/* Auth shell */}
        <Route element={<AuthLayout />}>
          <Route path="login" element={<LoginPage />} />
          <Route path="register" element={<RegisterPage />} />
          <Route path="verify-email" element={<VerifyEmailPage />} />
          <Route path="forgot-password" element={<ForgotPasswordPage />} />
          <Route path="reset-password" element={<ResetPasswordPage />} />
        </Route>

        {/* Authenticated role-guarded workspace */}
        <Route
          path="app"
          element={
            <RequireAuth>
              <AppLayout />
            </RequireAuth>
          }
        >
          <Route index element={<AppIndexRedirect />} />

          {/* Account & Security (accessible to every authenticated role) */}
          <Route path="account/profile" element={<ProfileAndBankPage />} />
          <Route path="account/kyc" element={<KycPage />} />
          <Route path="account/security" element={<SecurityAndSessionsPage />} />

          {/* Buyer */}
          <Route element={<RequireRole allow={[Role.Buyer, Role.Admin]} />}>
            <Route
              path="buyer/overview"
              element={<WorkspaceSectionPage titleKey="nav.dashboard" />}
            />
            <Route path="buyer/*" element={<WorkspaceSectionPage titleKey="roles.buyer" />} />
          </Route>

          {/* Participant */}
          <Route element={<RequireRole allow={[Role.Participant, Role.Admin]} />}>
            <Route
              path="participant/overview"
              element={<WorkspaceSectionPage titleKey="nav.dashboard" />}
            />
            <Route
              path="participant/*"
              element={<WorkspaceSectionPage titleKey="roles.participant" />}
            />
          </Route>

          {/* Retailer (includes offline POS terminal) */}
          <Route element={<RequireRole allow={[Role.Retailer, Role.Sales, Role.Admin]} />}>
            <Route
              path="retailer/overview"
              element={<WorkspaceSectionPage titleKey="nav.dashboard" />}
            />
            <Route path="retailer/pos" element={<PosTerminalPage />} />
            <Route path="retailer/*" element={<WorkspaceSectionPage titleKey="roles.retailer" />} />
          </Route>

          {/* Supplier */}
          <Route element={<RequireRole allow={[Role.Supplier, Role.Admin]} />}>
            <Route
              path="supplier/overview"
              element={<WorkspaceSectionPage titleKey="nav.dashboard" />}
            />
            <Route path="supplier/*" element={<WorkspaceSectionPage titleKey="roles.supplier" />} />
          </Route>

          {/* CVC Staff (Sales & Inspector) */}
          <Route element={<RequireRole allow={[Role.Sales, Role.Inspector, Role.Admin]} />}>
            <Route
              path="staff/overview"
              element={<WorkspaceSectionPage titleKey="nav.dashboard" />}
            />
            <Route path="staff/*" element={<WorkspaceSectionPage titleKey="roles.sales" />} />
          </Route>
        </Route>

        {/* Admin workspace */}
        <Route
          path="admin"
          element={
            <RequireAuth>
              <RequireRole allow={[Role.Admin]}>
                <AppLayout />
              </RequireRole>
            </RequireAuth>
          }
        >
          <Route index element={<Navigate to="/admin/overview" replace />} />
          <Route path="overview" element={<WorkspaceSectionPage titleKey="nav.dashboard" />} />
          <Route path="*" element={<WorkspaceSectionPage titleKey="roles.admin" />} />
        </Route>

        {/* Catch-all 404 */}
        <Route element={<PublicLayout />}>
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
