import type { KycLevel, Role } from '@cvc/shared';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';

import { Button, Card, Notice, PageSkeleton } from '@/components/ui';
import { useAuth } from '@/features/auth/AuthContext';
import { ForbiddenPage } from '@/features/errors/ErrorPages';

export function RequireAuth({ children }: { children?: ReactNode }) {
  const location = useLocation();
  const { initialized, isAuthenticated } = useAuth();

  if (!initialized) {
    return <PageSkeleton />;
  }

  if (!isAuthenticated) {
    const next = encodeURIComponent(`${location.pathname}${location.search}`);
    return <Navigate to={`/login?next=${next}`} replace />;
  }

  return children ? <>{children}</> : <Outlet />;
}

export function RequireRole({ allow, children }: { allow: Role[]; children?: ReactNode }) {
  const location = useLocation();
  const { initialized, isAuthenticated, activeRole } = useAuth();

  if (!initialized) {
    return <PageSkeleton />;
  }

  if (!isAuthenticated) {
    const next = encodeURIComponent(`${location.pathname}${location.search}`);
    return <Navigate to={`/login?next=${next}`} replace />;
  }

  if (!activeRole || !allow.includes(activeRole)) {
    return <ForbiddenPage />;
  }

  return children ? <>{children}</> : <Outlet />;
}

export function RequireKyc({
  level = 'BASIC',
  children,
}: {
  level?: KycLevel;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const { initialized, meetsKycLevel, kycStatus } = useAuth();

  if (!initialized) {
    return <PageSkeleton />;
  }

  if (!meetsKycLevel(level)) {
    const needsBank = level === 'FULL' && kycStatus === 'APPROVED';
    return (
      <Card className="mx-auto max-w-xl">
        <Notice variant="warning" title={t('kyc.kycRequiredTitle')}>
          <p className="mb-3">
            {level === 'FULL' ? t('kyc.kycFullRequiredBody') : t('kyc.kycRequiredBody')}
          </p>
          <div className="flex flex-wrap gap-2">
            <Link to={needsBank ? '/app/account/profile' : '/app/account/kyc'}>
              <Button size="sm" iconRight="arrow">
                {needsBank ? t('kyc.goToBank') : t('kyc.goToKyc')}
              </Button>
            </Link>
          </div>
        </Notice>
      </Card>
    );
  }

  return children ? <>{children}</> : <Outlet />;
}
