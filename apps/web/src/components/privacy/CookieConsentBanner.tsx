import { CURRENT_TERMS_VERSION } from '@cvc/shared';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { Button, Switch } from '@/components/ui';
import { useAuth } from '@/features/auth/AuthContext';
import { apiRequest } from '@/lib/api-client';
import {
  type CookieConsentPreferences,
  getCookieConsent,
  subscribeCookieConsent,
  writeCookieConsent,
} from '@/lib/cookie-consent';
import { syncAnalyticsWithConsent } from '@/lib/telemetry';

export function CookieConsentBanner() {
  const { t } = useTranslation();
  const { isAuthenticated } = useAuth();

  const [consent, setConsent] = useState<CookieConsentPreferences | null>(() => getCookieConsent());
  const [customizing, setCustomizing] = useState(false);
  const [functional, setFunctional] = useState(true);
  const [analytics, setAnalytics] = useState(false);

  useEffect(() => {
    return subscribeCookieConsent((next) => {
      setConsent(next);
    });
  }, []);

  if (consent) return null;

  const persistChoice = (nextFunctional: boolean, nextAnalytics: boolean) => {
    const saved = writeCookieConsent({
      functional: nextFunctional,
      analytics: nextAnalytics,
      version: CURRENT_TERMS_VERSION,
    });
    syncAnalyticsWithConsent();
    const endpoint = isAuthenticated
      ? '/api/v1/me/privacy/cookies'
      : '/api/v1/public/cookie-consent';
    void apiRequest(endpoint, {
      method: 'POST',
      body: {
        necessary: true,
        functional: saved.functional,
        analytics: saved.analytics,
        version: saved.version,
      },
      skipAuth: !isAuthenticated,
      retries: 0,
    }).catch(() => undefined);
  };

  return (
    <aside
      role="region"
      aria-label={t('privacy.bannerTitle')}
      data-testid="cookie-consent-banner"
      className="fixed inset-x-0 bottom-0 z-40 max-h-[90dvh] overflow-y-auto overscroll-contain border-t border-line bg-surface p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-modal"
    >
      <div className="mx-auto max-w-6xl space-y-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between lg:gap-6">
          <div className="min-w-0 max-w-3xl space-y-1">
            <h2 className="text-sm font-extrabold text-ink">{t('privacy.bannerTitle')}</h2>
            <p className="text-xs leading-relaxed text-muted">{t('privacy.bannerBody')}</p>
            <Link
              to="/legal/privacy"
              className="inline-block text-xs font-bold text-teal hover:underline"
            >
              {t('privacy.policyLinkLabel')} →
            </Link>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap lg:shrink-0 [&>button]:min-h-11">
            <Button
              size="sm"
              variant="secondary"
              className="col-span-2"
              aria-expanded={customizing}
              onClick={() => setCustomizing((prev) => !prev)}
            >
              {t('privacy.customizeAction')}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => persistChoice(false, false)}>
              {t('privacy.necessaryOnlyAction')}
            </Button>
            <Button size="sm" variant="primary" onClick={() => persistChoice(true, true)}>
              {t('privacy.acceptAllAction')}
            </Button>
          </div>
        </div>

        {customizing ? (
          <div className="grid grid-cols-1 gap-3 rounded-md border border-line bg-surface-alt p-3 text-xs md:grid-cols-3">
            <div className="space-y-1">
              <Switch
                checked
                disabled
                onChange={() => undefined}
                label={t('privacy.groupNecessaryLabel')}
              />
              <p className="text-[11px] text-muted">{t('privacy.groupNecessaryDesc')}</p>
            </div>

            <div className="space-y-1">
              <Switch
                checked={functional}
                onChange={setFunctional}
                label={t('privacy.groupFunctionalLabel')}
              />
              <p className="text-[11px] text-muted">{t('privacy.groupFunctionalDesc')}</p>
            </div>

            <div className="space-y-1">
              <Switch
                checked={analytics}
                onChange={setAnalytics}
                label={t('privacy.groupAnalyticsLabel')}
              />
              <p className="text-[11px] text-muted">{t('privacy.groupAnalyticsDesc')}</p>
            </div>

            <div className="col-span-full flex justify-end pt-1">
              <Button
                size="sm"
                className="min-h-11"
                onClick={() => persistChoice(functional, analytics)}
              >
                {t('privacy.savePreferencesAction')}
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </aside>
  );
}
