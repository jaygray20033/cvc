import { Role } from '@cvc/shared';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { Button, Card, EmptyState, Notice } from '@/components/ui';
import { useAuth } from '@/features/auth/AuthContext';

export default function WorkspaceSectionPage({ titleKey }: { titleKey: string }) {
  const { t } = useTranslation();
  const { activeRole, kycStatus } = useAuth();
  const sectionName = t(titleKey);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-extrabold">
          {t('workspace.readyTitle', { section: sectionName })}
        </h1>
        <p className="mt-1 text-xs text-muted">{t('workspace.readySubtitle')}</p>
      </div>

      {kycStatus !== 'APPROVED' ? (
        <Notice variant="warning" title={t('kyc.kycRequiredTitle')}>
          <div className="mt-2">
            <Link to="/app/account/kyc">
              <Button size="sm" iconRight="arrow">
                {t('kyc.goToKyc')}
              </Button>
            </Link>
          </div>
        </Notice>
      ) : null}

      <Card>
        <EmptyState
          title={sectionName}
          action={
            <div className="flex flex-wrap justify-center gap-2">
              {activeRole === Role.Retailer ? (
                <Link to="/app/retailer/pos">
                  <Button size="sm" icon="scan">
                    {t('workspace.openPosShortcut')}
                  </Button>
                </Link>
              ) : null}
              <Link to="/app/account/kyc">
                <Button variant="secondary" size="sm" icon="idCard">
                  {t('workspace.openKycShortcut')}
                </Button>
              </Link>
            </div>
          }
        />
      </Card>
    </div>
  );
}
