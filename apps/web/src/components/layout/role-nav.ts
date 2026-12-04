import { Role } from '@cvc/shared';

import type { IconName } from '@/components/icons/icon-paths';

// F5 — Role navigation ported from demo `app.js` (`navItems` & `roleNav`),
// mapped to Phase 6B production routes and stripped of all demo-only items.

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

export function getRoleNavItems(role: Role | string | null | undefined): NavItemConfig[] {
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
          key: 'settlements',
          labelKey: 'nav.settlements',
          icon: 'wallet',
          to: '/app/retailer/settlements',
        },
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
          key: 'supplier',
          labelKey: 'nav.supplier',
          icon: 'factory',
          to: '/app/supplier/products',
        },
        { key: 'orders', labelKey: 'nav.orders', icon: 'truck', to: '/app/supplier/orders' },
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
      ];
    case Role.Sales:
      return [
        { key: 'overview', labelKey: 'nav.dashboard', icon: 'grid', to: '/app/staff/overview' },
        { key: 'network', labelKey: 'nav.network', icon: 'users', to: '/app/staff/network' },
        { key: 'campaigns', labelKey: 'nav.campaigns', icon: 'box', to: '/app/staff/campaigns' },
        { key: 'messages', labelKey: 'nav.messages', icon: 'message', to: '/app/staff/messages' },
        { key: 'reports', labelKey: 'nav.reports', icon: 'chart', to: '/app/staff/reports' },
      ];
    case Role.Inspector:
      return [
        { key: 'overview', labelKey: 'nav.dashboard', icon: 'grid', to: '/app/staff/overview' },
        {
          key: 'inspection',
          labelKey: 'nav.inspection',
          icon: 'shield',
          to: '/app/staff/inspection',
        },
        { key: 'network', labelKey: 'nav.network', icon: 'users', to: '/app/staff/network' },
        { key: 'messages', labelKey: 'nav.messages', icon: 'message', to: '/app/staff/messages' },
        { key: 'reports', labelKey: 'nav.reports', icon: 'chart', to: '/app/staff/reports' },
      ];
    case Role.Admin:
      return [
        { key: 'overview', labelKey: 'nav.dashboard', icon: 'grid', to: '/admin/overview' },
        { key: 'orders', labelKey: 'nav.orders', icon: 'truck', to: '/admin/orders' },
        { key: 'campaigns', labelKey: 'nav.campaigns', icon: 'box', to: '/admin/campaigns' },
        { key: 'allocation', labelKey: 'nav.allocation', icon: 'truck', to: '/admin/allocation' },
        { key: 'inventory', labelKey: 'nav.inventory', icon: 'box', to: '/admin/inventory' },
        {
          key: 'settlements',
          labelKey: 'nav.settlements',
          icon: 'wallet',
          to: '/admin/settlements',
        },
        {
          key: 'supplier-accounts',
          labelKey: 'nav.supplierAccounts',
          icon: 'users',
          to: '/admin/suppliers',
        },
        { key: 'claims', labelKey: 'nav.claims', icon: 'shield', to: '/admin/claims' },
        { key: 'network', labelKey: 'nav.network', icon: 'users', to: '/admin/network' },
        { key: 'showroom', labelKey: 'nav.showroom', icon: 'globe', to: '/admin/showroom' },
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
];
