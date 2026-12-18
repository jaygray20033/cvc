import { Role } from '@cvc/shared';

import type { IconName } from '@/components/icons/icon-paths';
import { hasCnSourcingAccess, isCnSourcingOnlyRoles } from '@/lib/i18n';

// F5 / F62 — Role navigation mapped to production routes. Every role includes shared messages & notifications.

export interface NavItemConfig {
  key: string;
  labelKey: string;
  icon: IconName;
  to: string;
}

export function roleHomePath(role: Role | string | null | undefined): string {
  switch (role) {
    case Role.Participant:
      return '/app/participant/overview';
    case Role.Retailer:
      return '/app/retailer/overview';
    case Role.Supplier:
      return '/app/supplier/overview';
    case Role.Sales:
    case Role.Inspector:
      return '/app/staff/overview';
    case Role.Admin:
      return '/admin/overview';
    case Role.Buyer:
    default:
      return '/app/buyer/overview';
  }
}

export function roleNotificationsPath(role: Role | string | null | undefined): string {
  switch (role) {
    case Role.Participant:
      return '/app/participant/notifications';
    case Role.Retailer:
      return '/app/retailer/notifications';
    case Role.Supplier:
      return '/app/supplier/notifications';
    case Role.Sales:
    case Role.Inspector:
      return '/app/staff/notifications';
    case Role.Admin:
      return '/admin/notifications';
    case Role.Buyer:
    default:
      return '/app/buyer/notifications';
  }
}

export function roleMessagesPath(role: Role | string | null | undefined): string {
  switch (role) {
    case Role.Participant:
      return '/app/participant/messages';
    case Role.Retailer:
      return '/app/retailer/messages';
    case Role.Supplier:
      return '/app/supplier/messages';
    case Role.Sales:
    case Role.Inspector:
      return '/app/staff/messages';
    case Role.Admin:
      return '/admin/messages';
    case Role.Buyer:
    default:
      return '/app/buyer/messages';
  }
}

/**
 * H1.2 — Quick links shown inside the public-header account menu for customer
 * roles. Everything points into that role's own workspace.
 */
export function customerQuickLinks(
  role: Role | string | null | undefined,
): Array<{ key: string; labelKey: string; to: string }> {
  switch (role) {
    case Role.Participant:
      return [
        { key: 'my-programmes', labelKey: 'nav.campaigns', to: '/app/participant/campaigns' },
        { key: 'wallet', labelKey: 'nav.wallet', to: '/app/participant/wallet' },
        { key: 'returns', labelKey: 'nav.returns45d', to: '/app/participant/returns' },
      ];
    case Role.Retailer:
      return [
        { key: 'my-store', labelKey: 'nav.retail', to: '/app/retailer/store' },
        { key: 'retail-catalog', labelKey: 'nav.retailCatalog', to: '/app/retailer/catalog' },
        { key: 'settlements', labelKey: 'nav.settlements', to: '/app/retailer/settlements' },
      ];
    case Role.Buyer:
    default:
      return [
        { key: 'my-orders', labelKey: 'nav.myOrders', to: '/app/buyer/orders' },
        { key: 'my-rfqs', labelKey: 'nav.myRfqs', to: '/app/buyer/rfqs' },
      ];
  }
}

export function getRoleNavItems(
  role: Role | string | null | undefined,
  heldRoles?: readonly string[] | null,
): NavItemConfig[] {
  switch (role) {
    case Role.Participant:
      return [
        {
          key: 'overview',
          labelKey: 'nav.myContainer',
          icon: 'grid',
          to: '/app/participant/overview',
        },
        {
          key: 'campaigns',
          labelKey: 'nav.campaigns',
          icon: 'box',
          to: '/app/participant/campaigns',
        },
        {
          key: 'goods',
          labelKey: 'nav.goodsHandover',
          icon: 'truck',
          to: '/app/participant/goods',
        },
        {
          key: 'returns',
          labelKey: 'nav.returns45d',
          icon: 'shield',
          to: '/app/participant/returns',
        },
        {
          key: 'wallet',
          labelKey: 'nav.wallet',
          icon: 'wallet',
          to: '/app/participant/wallet',
        },
        {
          key: 'settlements',
          labelKey: 'nav.settlements',
          icon: 'file',
          to: '/app/participant/settlements',
        },
        {
          key: 'intelligence',
          labelKey: 'nav.intelligence',
          icon: 'chart',
          to: '/app/participant/intelligence',
        },
        {
          key: 'messages',
          labelKey: 'nav.messages',
          icon: 'message',
          to: '/app/participant/messages',
        },
        {
          key: 'notifications',
          labelKey: 'nav.notifications',
          icon: 'bell',
          to: '/app/participant/notifications',
        },
        { key: 'reports', labelKey: 'nav.reports', icon: 'chart', to: '/app/participant/reports' },
      ];
    case Role.Retailer:
      return [
        { key: 'overview', labelKey: 'nav.dashboard', icon: 'grid', to: '/app/retailer/overview' },
        {
          key: 'retail-catalog',
          labelKey: 'nav.retailCatalog',
          icon: 'search',
          to: '/app/retailer/catalog',
        },
        { key: 'retail', labelKey: 'nav.retail', icon: 'store', to: '/app/retailer/store' },
        { key: 'pos', labelKey: 'nav.pos', icon: 'scan', to: '/app/retailer/pos' },
        {
          key: 'allocation',
          labelKey: 'nav.allocation',
          icon: 'truck',
          to: '/app/retailer/allocation',
        },
        {
          key: 'settlements',
          labelKey: 'nav.settlements',
          icon: 'file',
          to: '/app/retailer/settlements',
        },
        { key: 'wallet', labelKey: 'nav.wallet', icon: 'wallet', to: '/app/retailer/wallet' },
        {
          key: 'messages',
          labelKey: 'nav.messages',
          icon: 'message',
          to: '/app/retailer/messages',
        },
        {
          key: 'notifications',
          labelKey: 'nav.notifications',
          icon: 'bell',
          to: '/app/retailer/notifications',
        },
        { key: 'reports', labelKey: 'nav.reports', icon: 'chart', to: '/app/retailer/reports' },
      ];
    case Role.Supplier:
      return [
        { key: 'overview', labelKey: 'nav.dashboard', icon: 'grid', to: '/app/supplier/overview' },
        {
          key: 'products',
          labelKey: 'nav.supplier',
          icon: 'factory',
          to: '/app/supplier/products',
        },
        {
          key: 'storefront',
          labelKey: 'nav.storefront',
          icon: 'store',
          to: '/app/supplier/storefront',
        },
        {
          key: 'requests',
          labelKey: 'nav.supplierRequests',
          icon: 'file',
          to: '/app/supplier/requests',
        },
        { key: 'orders', labelKey: 'nav.orders', icon: 'truck', to: '/app/supplier/orders' },
        {
          key: 'profile',
          labelKey: 'nav.supplierProfile',
          icon: 'building',
          to: '/app/supplier/profile',
        },
        {
          key: 'messages',
          labelKey: 'nav.messages',
          icon: 'message',
          to: '/app/supplier/messages',
        },
        {
          key: 'notifications',
          labelKey: 'nav.notifications',
          icon: 'bell',
          to: '/app/supplier/notifications',
        },
        { key: 'reports', labelKey: 'nav.reports', icon: 'chart', to: '/app/supplier/reports' },
      ];
    case Role.Sales: {
      if (isCnSourcingOnlyRoles(heldRoles)) {
        return [
          {
            key: 'cn-sourcing',
            labelKey: 'nav.cnSourcing',
            icon: 'globe',
            to: '/app/staff/cn-sourcing',
          },
          {
            key: 'sourcing-warehouse',
            labelKey: 'nav.sourcingWarehouse',
            icon: 'box',
            to: '/app/staff/sourcing-warehouse',
          },
          { key: 'messages', labelKey: 'nav.messages', icon: 'message', to: '/app/staff/messages' },
          {
            key: 'notifications',
            labelKey: 'nav.notifications',
            icon: 'bell',
            to: '/app/staff/notifications',
          },
        ];
      }
      return [
        { key: 'overview', labelKey: 'nav.dashboard', icon: 'grid', to: '/app/staff/overview' },
        {
          key: 'vn-intake',
          labelKey: 'nav.vnIntake',
          icon: 'clock',
          to: '/app/staff/vn-intake',
        },
        ...(hasCnSourcingAccess(heldRoles)
          ? [
              {
                key: 'cn-sourcing',
                labelKey: 'nav.cnSourcing',
                icon: 'globe' as const,
                to: '/app/staff/cn-sourcing',
              },
            ]
          : []),
        {
          key: 'sourcing-warehouse',
          labelKey: 'nav.sourcingWarehouse',
          icon: 'box',
          to: '/app/staff/sourcing-warehouse',
        },
        {
          key: 'pipeline',
          labelKey: 'nav.staffPipeline',
          icon: 'file',
          to: '/app/staff/pipeline',
        },
        { key: 'network', labelKey: 'nav.network', icon: 'users', to: '/app/staff/network' },
        { key: 'campaigns', labelKey: 'nav.campaigns', icon: 'box', to: '/app/staff/campaigns' },
        {
          key: 'logistics',
          labelKey: 'nav.staffLogistics',
          icon: 'truck',
          to: '/app/staff/logistics',
        },
        { key: 'messages', labelKey: 'nav.messages', icon: 'message', to: '/app/staff/messages' },
        {
          key: 'notifications',
          labelKey: 'nav.notifications',
          icon: 'bell',
          to: '/app/staff/notifications',
        },
        { key: 'reports', labelKey: 'nav.reports', icon: 'chart', to: '/app/staff/reports' },
      ];
    }
    case Role.Inspector:
      return [
        { key: 'overview', labelKey: 'nav.dashboard', icon: 'grid', to: '/app/staff/overview' },
        {
          key: 'inspection',
          labelKey: 'nav.inspection',
          icon: 'shield',
          to: '/app/staff/inspection',
        },
        { key: 'qc', labelKey: 'nav.staffQc', icon: 'check', to: '/app/staff/qc' },
        { key: 'messages', labelKey: 'nav.messages', icon: 'message', to: '/app/staff/messages' },
        {
          key: 'notifications',
          labelKey: 'nav.notifications',
          icon: 'bell',
          to: '/app/staff/notifications',
        },
      ];
    case Role.Admin:
      return [
        { key: 'overview', labelKey: 'nav.dashboard', icon: 'grid', to: '/admin/overview' },
        {
          key: 'vn-intake',
          labelKey: 'nav.vnIntake',
          icon: 'clock',
          to: '/app/staff/vn-intake',
        },
        {
          key: 'cn-sourcing',
          labelKey: 'nav.cnSourcing',
          icon: 'globe',
          to: '/app/staff/cn-sourcing',
        },
        {
          key: 'sourcing-warehouse',
          labelKey: 'nav.sourcingWarehouse',
          icon: 'box',
          to: '/app/staff/sourcing-warehouse',
        },
        { key: 'users', labelKey: 'nav.adminUsers', icon: 'users', to: '/admin/users' },
        { key: 'catalog', labelKey: 'nav.adminCatalog', icon: 'store', to: '/admin/catalog' },
        { key: 'campaigns', labelKey: 'nav.campaigns', icon: 'box', to: '/admin/campaigns' },
        { key: 'finance', labelKey: 'nav.adminFinance', icon: 'wallet', to: '/admin/finance' },
        {
          key: 'operations',
          labelKey: 'nav.adminOperations',
          icon: 'shield',
          to: '/admin/operations',
        },
        {
          key: 'admin-settings',
          labelKey: 'nav.adminSettings',
          icon: 'lock',
          to: '/admin/settings',
        },
        { key: 'messages', labelKey: 'nav.messages', icon: 'message', to: '/admin/messages' },
        {
          key: 'notifications',
          labelKey: 'nav.notifications',
          icon: 'bell',
          to: '/admin/notifications',
        },
        { key: 'reports', labelKey: 'nav.reports', icon: 'chart', to: '/admin/reports' },
      ];
    case Role.Buyer:
    default:
      return [
        { key: 'overview', labelKey: 'nav.dashboard', icon: 'grid', to: '/app/buyer/overview' },
        { key: 'market', labelKey: 'nav.market', icon: 'search', to: '/market' },
        { key: 'rfqs', labelKey: 'nav.rfqs', icon: 'file', to: '/app/buyer/rfqs' },
        { key: 'orders', labelKey: 'nav.orders', icon: 'truck', to: '/app/buyer/orders' },
        { key: 'inventory', labelKey: 'nav.inventory', icon: 'box', to: '/app/buyer/inventory' },
        { key: 'claims', labelKey: 'nav.claims', icon: 'shield', to: '/app/buyer/claims' },
        { key: 'funding', labelKey: 'nav.funding', icon: 'building', to: '/app/buyer/funding' },
        { key: 'messages', labelKey: 'nav.messages', icon: 'message', to: '/app/buyer/messages' },
        {
          key: 'notifications',
          labelKey: 'nav.notifications',
          icon: 'bell',
          to: '/app/buyer/notifications',
        },
        { key: 'reports', labelKey: 'nav.reports', icon: 'chart', to: '/app/buyer/reports' },
      ];
  }
}

export const ACCOUNT_NAV_ITEMS: NavItemConfig[] = [
  { key: 'profile', labelKey: 'nav.accountProfile', icon: 'users', to: '/app/account/profile' },
  { key: 'kyc', labelKey: 'nav.accountKyc', icon: 'idCard', to: '/app/account/kyc' },
  { key: 'security', labelKey: 'nav.accountSecurity', icon: 'lock', to: '/app/account/security' },
  { key: 'privacy', labelKey: 'nav.accountPrivacy', icon: 'shield', to: '/app/account/privacy' },
];
