import { Role } from '@cvc/shared';
import { lazy, Suspense } from 'react';
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';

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
import { hasCnSourcingAccess, isCnSourcingOnlyRoles } from '@/lib/i18n';

const GuestSupplierDealRoomPage = lazy(
  () => import('@/features/deal-room/GuestSupplierDealRoomPage'),
);
const PublicLandingPage = lazy(() => import('@/features/public/PublicLandingPage'));
const CatalogPage = lazy(() => import('@/features/public/CatalogPage'));
const ProductDetailPage = lazy(() => import('@/features/public/ProductDetailPage'));
const PublicStoresListPage = lazy(() => import('@/features/public/PublicStoresListPage'));
const PublicStoreDetailPage = lazy(() => import('@/features/public/PublicStoreDetailPage'));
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
const PrivacyCenterPage = lazy(() => import('@/features/account/pages/PrivacyCenterPage'));
const PosTerminalPage = lazy(() => import('@/features/pos/PosTerminalPage'));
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

const RetailerCatalogPage = lazy(() => import('@/features/retailer/pages/RetailerCatalogPage'));
const RetailerListingDetailPage = lazy(
  () => import('@/features/retailer/pages/RetailerListingDetailPage'),
);
const RetailerStorePage = lazy(() => import('@/features/retailer/pages/RetailerStorePage'));
const RetailerAllocationPage = lazy(
  () => import('@/features/retailer/pages/RetailerAllocationPage'),
);
const RetailerSettlementsPage = lazy(
  () => import('@/features/retailer/pages/RetailerSettlementsPage'),
);
const RetailerReportsPage = lazy(() => import('@/features/retailer/pages/RetailerReportsPage'));

const SupplierOverviewPage = lazy(() => import('@/features/supplier/pages/SupplierOverviewPage'));
const SupplierProductsPage = lazy(() => import('@/features/supplier/pages/SupplierProductsPage'));
const SupplierStorefrontPage = lazy(
  () => import('@/features/supplier/pages/SupplierStorefrontPage'),
);
const SupplierRequestsPage = lazy(() => import('@/features/supplier/pages/SupplierRequestsPage'));
const SupplierOrdersPage = lazy(() => import('@/features/supplier/pages/SupplierOrdersPage'));
const SupplierOrderDetailPage = lazy(
  () => import('@/features/supplier/pages/SupplierOrderDetailPage'),
);
const SupplierProfilePage = lazy(() => import('@/features/supplier/pages/SupplierProfilePage'));
const SupplierReportsPage = lazy(() => import('@/features/supplier/pages/SupplierReportsPage'));

const StaffOverviewPage = lazy(() => import('@/features/staff/pages/StaffOverviewPage'));
const VnIntakeWorkspacePage = lazy(() => import('@/features/staff/pages/VnIntakeWorkspacePage'));
const CnSourcingWorkspacePage = lazy(
  () => import('@/features/staff/pages/CnSourcingWorkspacePage'),
);
const SourcingWarehousePage = lazy(() => import('@/features/staff/pages/SourcingWarehousePage'));
const SalesPipelinePage = lazy(() => import('@/features/staff/pages/SalesPipelinePage'));
const StaffNetworkCrmPage = lazy(() => import('@/features/staff/pages/StaffNetworkCrmPage'));
const FieldInspectionPage = lazy(() => import('@/features/staff/pages/FieldInspectionPage'));
const StaffReportsPage = lazy(() => import('@/features/staff/pages/StaffReportsPage'));

const AdminDashboardPage = lazy(() => import('@/features/admin/pages/AdminDashboardPage'));
const AdminUsersAndKycPage = lazy(() => import('@/features/admin/pages/AdminUsersAndKycPage'));
const AdminCatalogPage = lazy(() => import('@/features/admin/pages/AdminCatalogPage'));
const AdminCampaignsPage = lazy(() => import('@/features/admin/pages/AdminCampaignsPage'));
const AdminFinancePage = lazy(() => import('@/features/admin/pages/AdminFinancePage'));
const AdminOperationsPage = lazy(() => import('@/features/admin/pages/AdminOperationsPage'));
const AdminSettingsPage = lazy(() => import('@/features/admin/pages/AdminSettingsPage'));
const SupportAssignmentPage = lazy(() => import('@/features/deal-room/RoomSupport'));
const AdminReportsPage = lazy(() => import('@/features/admin/pages/AdminReportsPage'));

// Route old bookmarks before mounting any staff page or starting its queries.
function StaffWorkspaceGuard() {
  const { me, activeRole } = useAuth();
  const { pathname } = useLocation();
  if (activeRole !== Role.Sales) return <Outlet />;
  const section = pathname.toLowerCase().split('/')[3];
  if (
    isCnSourcingOnlyRoles(me?.roles) &&
    !['cn-sourcing', 'sourcing-warehouse', 'messages', 'notifications'].includes(section)
  ) {
    return <Navigate replace to="/app/staff/cn-sourcing" />;
  }
  if (section === 'cn-sourcing' && !hasCnSourcingAccess(me?.roles))
    return <Navigate replace to="/app/staff/vn-intake" />;
  return <Outlet />;
}
function AppIndexRedirect() {
  const { activeRole } = useAuth();
  return <Navigate to={roleHomePath(activeRole)} replace />;
}

// H4.2 — public/guest entry point for the sourcing-request form. Signed-out
// visitors continue through /login (RequireAuth preserves pathname + search).
function PublicRfqEntryRedirect() {
  const location = useLocation();
  return <Navigate to={`/app/buyer/rfqs/new${location.search}`} replace />;
}

export function AppRouter() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Routes>
        <Route path="guest/deal/:token" element={<GuestSupplierDealRoomPage />} />
        {/* Public shell (F13 – F18) */}
        <Route element={<PublicLayout />}>
          <Route index element={<PublicLandingPage />} />
          <Route path="market" element={<CatalogPage />} />
          <Route path="market/:sku" element={<ProductDetailPage />} />
          <Route path="san-pham/:slug" element={<ProductDetailPage />} />
          <Route path="gian-hang" element={<PublicStoresListPage />} />
          <Route path="gian-hang/:slug" element={<PublicStoreDetailPage />} />
          <Route path="yeu-cau-tim-nguon" element={<PublicRfqEntryRedirect />} />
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

          {/* Account, Security & Privacy (accessible to every authenticated role, F61) */}
          <Route path="account/profile" element={<ProfileAndBankPage />} />
          <Route path="account/kyc" element={<KycPage />} />
          <Route path="account/security" element={<SecurityAndSessionsPage />} />
          <Route path="account/privacy" element={<PrivacyCenterPage />} />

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

          {/* Retailer (Phase 6B.3: F38 – F42, includes offline POS terminal) */}
          <Route element={<RequireRole allow={[Role.Retailer, Role.Sales, Role.Admin]} />}>
            <Route path="retailer/overview" element={<RetailerStorePage />} />
            <Route path="retailer/catalog" element={<RetailerCatalogPage />} />
            <Route path="retailer/catalog/:id" element={<RetailerListingDetailPage />} />
            <Route path="retailer/store" element={<RetailerStorePage />} />
            <Route path="retailer/pos" element={<PosTerminalPage />} />
            <Route path="retailer/allocation" element={<RetailerAllocationPage />} />
            <Route path="retailer/settlements" element={<RetailerSettlementsPage />} />
            <Route path="retailer/wallet" element={<ParticipantWalletPage />} />
            <Route path="retailer/reports" element={<RetailerReportsPage />} />
            <Route path="retailer/notifications" element={<BuyerNotificationsPage />} />
            <Route path="retailer/messages" element={<BuyerSupportPage />} />
            <Route path="retailer/*" element={<Navigate to="/app/retailer/overview" replace />} />
          </Route>

          {/* Supplier (Phase 6B.4: F43 – F46 + G10 Storefront) */}
          <Route element={<RequireRole allow={[Role.Supplier, Role.Admin]} />}>
            <Route path="supplier/overview" element={<SupplierOverviewPage />} />
            <Route path="supplier/products" element={<SupplierProductsPage />} />
            <Route path="supplier/storefront" element={<SupplierStorefrontPage />} />
            <Route path="supplier/requests" element={<SupplierRequestsPage />} />
            <Route path="supplier/orders" element={<SupplierOrdersPage />} />
            <Route path="supplier/orders/:id" element={<SupplierOrderDetailPage />} />
            <Route path="supplier/profile" element={<SupplierProfilePage />} />
            <Route path="supplier/reports" element={<SupplierReportsPage />} />
            <Route path="supplier/notifications" element={<BuyerNotificationsPage />} />
            <Route path="supplier/messages" element={<BuyerSupportPage />} />
            <Route path="supplier/*" element={<Navigate to="/app/supplier/overview" replace />} />
          </Route>

          {/* CVC Staff: Sales & Field Inspector (Phase 6B.5: F47 – F48 + H5.2 VN Intake) */}
          <Route element={<RequireRole allow={[Role.Sales, Role.Inspector, Role.Admin]} />}>
            <Route element={<StaffWorkspaceGuard />}>
              <Route path="staff/overview" element={<StaffOverviewPage />} />
              <Route element={<RequireRole allow={[Role.Sales, Role.Admin]} />}>
                <Route path="staff/vn-intake" element={<VnIntakeWorkspacePage />} />
                <Route path="staff/vn-intake/:requestId" element={<VnIntakeWorkspacePage />} />
                <Route path="staff/cn-sourcing" element={<CnSourcingWorkspacePage />} />
                <Route path="staff/cn-sourcing/:taskId" element={<CnSourcingWorkspacePage />} />
                <Route path="staff/sourcing-warehouse" element={<SourcingWarehousePage />} />
                <Route
                  path="staff/sourcing-warehouse/:productId"
                  element={<SourcingWarehousePage />}
                />
              </Route>
              <Route path="staff/pipeline" element={<SalesPipelinePage defaultTab="pipeline" />} />
              <Route path="staff/orders" element={<SalesPipelinePage defaultTab="orders" />} />
              <Route
                path="staff/campaigns"
                element={<SalesPipelinePage defaultTab="campaigns" />}
              />
              <Route
                path="staff/logistics"
                element={<SalesPipelinePage defaultTab="logistics" />}
              />
              <Route path="staff/network" element={<StaffNetworkCrmPage />} />
              <Route
                path="staff/inspection"
                element={<FieldInspectionPage defaultTab="visits" />}
              />
              <Route path="staff/qc" element={<FieldInspectionPage defaultTab="qc" />} />
              <Route path="staff/reports" element={<StaffReportsPage />} />
              <Route path="staff/notifications" element={<BuyerNotificationsPage />} />
              <Route path="staff/messages" element={<BuyerSupportPage />} />
              <Route path="staff/*" element={<Navigate to="/app/staff/overview" replace />} />
            </Route>
          </Route>
        </Route>

        {/* Admin workspace (Phase 6B.5: F49 – F56 + G11) */}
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
          <Route path="overview" element={<AdminDashboardPage />} />
          <Route path="vn-intake" element={<VnIntakeWorkspacePage />} />
          <Route path="vn-intake/:requestId" element={<VnIntakeWorkspacePage />} />
          <Route path="cn-sourcing" element={<CnSourcingWorkspacePage />} />
          <Route path="cn-sourcing/:taskId" element={<CnSourcingWorkspacePage />} />
          <Route path="sourcing-warehouse" element={<SourcingWarehousePage />} />
          <Route path="sourcing-warehouse/:productId" element={<SourcingWarehousePage />} />
          <Route path="users" element={<AdminUsersAndKycPage />} />
          <Route path="kyc" element={<Navigate to="/admin/users?tab=kyc" replace />} />
          <Route path="catalog" element={<AdminCatalogPage />} />
          <Route
            path="suppliers"
            element={<Navigate to="/admin/catalog?tab=suppliers" replace />}
          />
          <Route
            path="supplier-accounts"
            element={<Navigate to="/admin/catalog?tab=suppliers" replace />}
          />
          <Route path="stores" element={<Navigate to="/admin/catalog?tab=stores" replace />} />
          <Route path="banners" element={<Navigate to="/admin/catalog?tab=banners" replace />} />
          <Route path="campaigns" element={<AdminCampaignsPage />} />
          <Route path="finance" element={<AdminFinancePage />} />
          <Route path="settlements" element={<AdminFinancePage defaultTab="disbursements" />} />
          <Route path="operations" element={<AdminOperationsPage />} />
          <Route path="claims" element={<AdminOperationsPage defaultTab="claims" />} />
          <Route path="inventory" element={<AdminOperationsPage defaultTab="inventory" />} />
          <Route path="allocation" element={<AdminOperationsPage defaultTab="allocations" />} />
          <Route path="qc" element={<AdminOperationsPage defaultTab="qc-inspection" />} />
          <Route path="returns" element={<AdminOperationsPage defaultTab="returns" />} />
          <Route path="orders" element={<SalesPipelinePage defaultTab="orders" />} />
          <Route path="network" element={<StaffNetworkCrmPage />} />
          <Route path="showroom" element={<ShowroomPage />} />
          <Route path="settings" element={<AdminSettingsPage />} />
          <Route path="audit" element={<AdminSettingsPage defaultTab="audit" />} />
          <Route path="reports" element={<AdminReportsPage />} />
          <Route path="notifications" element={<BuyerNotificationsPage />} />
          <Route path="deal-support/:roomId" element={<SupportAssignmentPage />} />
          <Route path="messages" element={<BuyerSupportPage />} />
          <Route path="*" element={<Navigate to="/admin/overview" replace />} />
        </Route>

        {/* Catch-all 404 */}
        <Route element={<PublicLayout />}>
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
