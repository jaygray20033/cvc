import { Currency, CURRENT_TERMS_VERSION } from '@cvc/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { type FormEvent, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import {
  AsyncStateView,
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  FormField,
  Notice,
  Switch,
  Textarea,
  useToast,
} from '@/components/ui';
import { ApiClientError, apiRequest } from '@/lib/api-client';
import { getCookieConsent, writeCookieConsent } from '@/lib/cookie-consent';
import { useUnsavedChangesWarning } from '@/lib/form-guards';
import { formatDateTime, formatMoney } from '@/lib/format';
import { syncAnalyticsWithConsent } from '@/lib/telemetry';

interface PrivacyOverviewResponse {
  user: {
    id: string;
    email: string;
    status: string;
    termsVersion: string | null;
    termsAcceptedAt: string | null;
    createdAt: string;
  } | null;
  consents: Array<{
    id: string;
    version: string;
    documentScope: string;
    acceptedAt: string;
  }>;
  obligations: {
    activeOrders: number;
    activeParticipations: number;
    walletBalance: string;
    hasOpenObligations: boolean;
  };
  pendingDeletionRequest: {
    id: string;
    requestedAt: string;
    details: unknown;
  } | null;
}

export default function PrivacyCenterPage() {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();

  const existingConsent = getCookieConsent();
  const [functional, setFunctional] = useState(existingConsent?.functional ?? true);
  const [analytics, setAnalytics] = useState(existingConsent?.analytics ?? false);
  const [deleteReason, setDeleteReason] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);

  useUnsavedChangesWarning(deleteReason.trim().length > 0);

  useEffect(() => {
    const cur = getCookieConsent();
    if (cur) {
      setFunctional(cur.functional);
      setAnalytics(cur.analytics);
    }
  }, []);

  const overviewQuery = useQuery({
    queryKey: ['me', 'privacy-overview'],
    queryFn: ({ signal }) => apiRequest<PrivacyOverviewResponse>('/api/v1/me/privacy', { signal }),
  });

  const saveCookieMutation = useMutation({
    mutationFn: async () => {
      const saved = writeCookieConsent({
        functional,
        analytics,
        version: CURRENT_TERMS_VERSION,
      });
      syncAnalyticsWithConsent();
      return apiRequest('/api/v1/me/privacy/cookies', {
        method: 'POST',
        body: {
          necessary: true,
          functional: saved.functional,
          analytics: saved.analytics,
          version: saved.version,
        },
      });
    },
    onSuccess: () => {
      setPageError(null);
      pushToast(t('privacy.consentSavedToast'));
      void overviewQuery.refetch();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const exportDataMutation = useMutation({
    mutationFn: () => apiRequest<Record<string, unknown>>('/api/v1/me/privacy/export'),
    onSuccess: (payload) => {
      setPageError(null);
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      if (typeof URL.createObjectURL === 'function') {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `cvc-personal-data-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
      }
      pushToast(t('privacy.exportedToast'));
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const requestDeletionMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/me/privacy/delete-request', {
        method: 'POST',
        body: { reason: deleteReason.trim() },
      }),
    onSuccess: () => {
      setPageError(null);
      setConfirmOpen(false);
      setDeleteReason('');
      pushToast(t('privacy.deleteRequestedToast'));
      void overviewQuery.refetch();
    },
    onError: (err) => {
      setConfirmOpen(false);
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const handleDeleteSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (deleteReason.trim().length < 5) return;
    setConfirmOpen(true);
  };

  const overview = overviewQuery.data;
  const hasObligations = Boolean(overview?.obligations.hasOpenObligations);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">{t('privacy.centerTitle')}</h1>
        <p className="mt-1 text-xs text-muted">{t('privacy.centerSubtitle')}</p>
      </div>

      {pageError ? <Notice variant="danger">{pageError}</Notice> : null}

      <Card className="space-y-4">
        <CardHeader title={t('privacy.cookieSectionTitle')} />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3 text-xs">
          <div className="space-y-1 rounded-md border border-line bg-surface-alt/50 p-3">
            <Switch
              checked
              disabled
              onChange={() => undefined}
              label={t('privacy.groupNecessaryLabel')}
            />
            <p className="text-[11px] text-muted">{t('privacy.groupNecessaryDesc')}</p>
          </div>

          <div className="space-y-1 rounded-md border border-line bg-surface-alt/50 p-3">
            <Switch
              checked={functional}
              onChange={setFunctional}
              label={t('privacy.groupFunctionalLabel')}
            />
            <p className="text-[11px] text-muted">{t('privacy.groupFunctionalDesc')}</p>
          </div>

          <div className="space-y-1 rounded-md border border-line bg-surface-alt/50 p-3">
            <Switch
              checked={analytics}
              onChange={setAnalytics}
              label={t('privacy.groupAnalyticsLabel')}
            />
            <p className="text-[11px] text-muted">{t('privacy.groupAnalyticsDesc')}</p>
          </div>
        </div>

        <div>
          <Button
            loading={saveCookieMutation.isPending}
            onClick={() => saveCookieMutation.mutate()}
          >
            {t('privacy.savePreferencesAction')}
          </Button>
        </div>
      </Card>

      <AsyncStateView
        isLoading={overviewQuery.isLoading}
        error={overviewQuery.error}
        onRetry={() => void overviewQuery.refetch()}
      >
        {overview ? (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card className="space-y-4">
              <CardHeader title={t('privacy.exportSectionTitle')} />
              <p className="text-xs leading-relaxed text-muted">{t('privacy.exportSectionBody')}</p>

              <Button
                variant="secondary"
                loading={exportDataMutation.isPending}
                onClick={() => exportDataMutation.mutate()}
              >
                {t('privacy.exportJsonAction')}
              </Button>

              {overview.consents.length > 0 ? (
                <div className="space-y-1.5 border-t border-line pt-3 text-xs">
                  {overview.consents.slice(0, 5).map((c) => (
                    <div key={c.id} className="flex items-center justify-between text-muted">
                      <span className="font-mono text-ink">
                        v{c.version} · {c.documentScope}
                      </span>
                      <span>{formatDateTime(c.acceptedAt, i18n.language)}</span>
                    </div>
                  ))}
                </div>
              ) : null}
            </Card>

            <Card className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardHeader title={t('privacy.deleteSectionTitle')} />
                {overview.pendingDeletionRequest ? (
                  <Badge tone="orange">{t('privacy.pendingDeletionBadge')}</Badge>
                ) : null}
              </div>

              <p className="text-xs leading-relaxed text-muted">{t('privacy.deleteSectionBody')}</p>

              {hasObligations ? (
                <Notice variant="warning">
                  <div className="space-y-1">
                    <div>{t('privacy.obligationsWarning')}</div>
                    <div className="font-mono text-[11px]">
                      Orders: {overview.obligations.activeOrders} · Lots:{' '}
                      {overview.obligations.activeParticipations} · Wallet:{' '}
                      {formatMoney(overview.obligations.walletBalance, Currency.VND, i18n.language)}
                    </div>
                  </div>
                </Notice>
              ) : null}

              <form onSubmit={handleDeleteSubmit} className="space-y-3" noValidate>
                <FormField label={t('privacy.deleteReasonLabel')} required>
                  {(props) => (
                    <Textarea
                      {...props}
                      rows={3}
                      disabled={hasObligations || Boolean(overview.pendingDeletionRequest)}
                      value={deleteReason}
                      onChange={(e) => setDeleteReason(e.target.value)}
                    />
                  )}
                </FormField>

                <Button
                  type="submit"
                  variant="danger"
                  disabled={
                    hasObligations ||
                    Boolean(overview.pendingDeletionRequest) ||
                    deleteReason.trim().length < 5 ||
                    requestDeletionMutation.isPending
                  }
                  loading={requestDeletionMutation.isPending}
                >
                  {t('privacy.submitDeleteAction')}
                </Button>
              </form>
            </Card>
          </div>
        ) : null}
      </AsyncStateView>

      <Card className="space-y-3">
        <CardHeader title={t('privacy.legalLinksHeading')} />
        <div className="flex flex-wrap gap-4 text-xs font-semibold text-teal">
          <Link to="/legal/privacy" className="hover:underline">
            {t('publicPages.legal.docs.privacy.tab')}
          </Link>
          <Link to="/legal/terms" className="hover:underline">
            {t('publicPages.legal.docs.terms.tab')}
          </Link>
          <Link to="/legal/refund-claims" className="hover:underline">
            {t('publicPages.legal.docs.refundClaims.tab')}
          </Link>
          <Link to="/legal/purchasing-risk" className="hover:underline">
            {t('publicPages.legal.docs.purchasingRisk.tab')}
          </Link>
        </div>
      </Card>

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => requestDeletionMutation.mutate()}
        title={t('privacy.deleteSectionTitle')}
        description={t('privacy.deleteSectionBody')}
        confirmLabel={t('privacy.submitDeleteAction')}
        danger
        loading={requestDeletionMutation.isPending}
      />
    </div>
  );
}
