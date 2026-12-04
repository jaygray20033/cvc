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
const CatalogPage = lazy(() => import('@/features/public/CatalogPage'));
const ProductDetailPage = lazy(() => import('@/features/public/ProductDetailPage'));
const ServicesGuidePage = lazy(() => import('@/features/public/ServicesGuidePage'));
const LegalPage = lazy(() => import('@/features/public/LegalPage'));
const ContactAndHelpPage = lazy(() => import('@/features/public/ContactAndHelpPage'));
const ShowroomPage = lazy(() => import('@/features/public/ShowroomPage'));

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

const BuyerOverviewPage = lazy(() => import('@/features/buyer/pages/BuyerOverviewPage'));
const BuyerRfqListPage = lazy(() => import('@/features/buyer/pages/BuyerRfqListPage'));
const BuyerCreateRfqPage = lazy(() => import('@/features/buyer/pages/BuyerCreateRfqPage'));
const BuyerRfqDetailPage = lazy(() => import('@/features/buyer/pages/BuyerRfqDetailPage'));
const BuyerOrdersListPage = lazy(() => import('@/features/buyer/pages/BuyerOrdersListPage'));
const BuyerOrderDetailPage = lazy(() => import('@/features/buyer/pages/BuyerOrderDetailPage'));
const BuyerClaimsPage = lazy(() => import('@/features/buyer/pages/BuyerClaimsPage'));
const BuyerInventoryPage = lazy(() => import('@/features/buyer/pages/BuyerInventoryPage'));
const BuyerReportsPage = lazy(() => import('@/features/buyer/pages/BuyerReportsPage'));
const BuyerFundingPage = lazy(() => import('@/features/buyer/pages/BuyerFundingPage'));
const BuyerNotificationsPage = lazy(() => import('@/features/buyer/pages/BuyerNotificationsPage'));
const BuyerSupportPage = lazy(() => import('@/features/buyer/pages/BuyerSupportPage'));

const ParticipantContainerPage = lazy(
  () => import('@/features/participant/pages/ParticipantContainerPage'),
);
const ParticipantCampaignsPage = lazy(
  () => import('@/features/participant/pages/ParticipantCampaignsPage'),
);
const ParticipantCampaignDetailPage = lazy(
  () => import('@/features/participant/pages/ParticipantCampaignDetailPage'),
);
const ParticipantSlotDetailPage = lazy(
  () => import('@/features/participant/pages/ParticipantSlotDetailPage'),
);
const ParticipantGoodsPage = lazy(
  () => import('@/features/participant/pages/ParticipantGoodsPage'),
);
const ParticipantWalletPage = lazy(
  () => import('@/features/participant/pages/ParticipantWalletPage'),
);
const ParticipantReturnsPage = lazy(
  () => import('@/features/participant/pages/ParticipantReturnsPage'),
);
const ParticipantSettlementsPage = lazy(
  () => import('@/features/participant/pages/ParticipantSettlementsPage'),
);
const ParticipantIntelligencePage = lazy(
  () => import('@/features/participant/pages/ParticipantIntelligencePage'),
);
const ParticipantReportsPage = lazy(
  () => import('@/features/participant/pages/ParticipantReportsPage'),
);

function AppIndexRedirect() {
  const { activeRole } = useAuth();
  return <Navigate to={roleHomePath(activeRole)} replace />;
}

export function AppRouter() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Routes>
        {/* Public shell (F13 – F18) */}
        <Route element={<PublicLayout />}>
          <Route index element={<PublicLandingPage />} />
          <Route path="market" element={<CatalogPage />} />
          <Route path="market/:sku" element={<ProductDetailPage />} />
          <Route path="san-pham/:slug" element={<ProductDetailPage />} />
          <Route path="services" element={<ServicesGuidePage />} />
          <Route path="campaigns" element={<Navigate to="/services?tab=purchasing" replace />} />
          <Route path="consignment" element={<Navigate to="/services?tab=consignment" replace />} />
          <Route path="legal" element={<LegalPage />} />
          <Route path="legal/:doc" element={<LegalPage />} />
          <Route path="contact" element={<ContactAndHelpPage />} />
          <Route path="showroom" element={<ShowroomPage />} />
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

          {/* Buyer (Phase 6B.1: F19 – F29) */}
          <Route element={<RequireRole allow={[Role.Buyer, Role.Admin]} />}>
            <Route path="buyer/overview" element={<BuyerOverviewPage />} />
            <Route path="buyer/rfqs" element={<BuyerRfqListPage />} />
            <Route path="buyer/rfqs/new" element={<BuyerCreateRfqPage />} />
            <Route path="buyer/rfqs/:id" element={<BuyerRfqDetailPage />} />
            <Route path="buyer/orders" element={<BuyerOrdersListPage />} />
            <Route path="buyer/orders/:id" element={<BuyerOrderDetailPage />} />
            <Route path="buyer/claims" element={<BuyerClaimsPage />} />
            <Route path="buyer/inventory" element={<BuyerInventoryPage />} />
            <Route path="buyer/reports" element={<BuyerReportsPage />} />
            <Route path="buyer/funding" element={<BuyerFundingPage />} />
            <Route path="buyer/notifications" element={<BuyerNotificationsPage />} />
            <Route path="buyer/messages" element={<BuyerSupportPage />} />
            <Route path="buyer/*" element={<Navigate to="/app/buyer/overview" replace />} />
          </Route>

          {/* Participant (Phase 6B.2: F30 – F37) */}
          <Route element={<RequireRole allow={[Role.Participant, Role.Admin]} />}>
            <Route path="participant/overview" element={<ParticipantContainerPage />} />
            <Route path="participant/container" element={<ParticipantContainerPage />} />
            <Route path="participant/campaigns" element={<ParticipantCampaignsPage />} />
            <Route path="participant/campaigns/:id" element={<ParticipantCampaignDetailPage />} />
            <Route path="participant/participations/:id" element={<ParticipantSlotDetailPage />} />
            <Route path="participant/goods" element={<ParticipantGoodsPage />} />
            <Route path="participant/wallet" element={<ParticipantWalletPage />} />
            <Route path="participant/returns" element={<ParticipantReturnsPage />} />
            <Route path="participant/settlements" element={<ParticipantSettlementsPage />} />
            <Route path="participant/intelligence" element={<ParticipantIntelligencePage />} />
            <Route path="participant/reports" element={<ParticipantReportsPage />} />
            <Route path="participant/notifications" element={<BuyerNotificationsPage />} />
            <Route path="participant/messages" element={<BuyerSupportPage />} />
            <Route
              path="participant/*"
              element={<Navigate to="/app/participant/overview" replace />}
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
