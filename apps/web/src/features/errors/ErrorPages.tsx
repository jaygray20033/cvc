import { Component, type ErrorInfo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';

import { Icon } from '@/components/icons/Icon';
import type { IconName } from '@/components/icons/icon-paths';
import { Button, Card } from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';
import { captureClientException } from '@/lib/telemetry';

function StatusScreen({
  icon,
  title,
  description,
  requestId,
  onRetry,
  extraAction,
}: {
  icon: IconName;
  title: string;
  description: string;
  requestId?: string;
  onRetry?: () => void;
  extraAction?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="mx-auto flex min-h-[60vh] max-w-lg items-center justify-center px-4 py-12">
      <Card className="w-full text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-mint text-teal">
          <Icon name={icon} size={24} />
        </div>
        <h1 className="text-xl font-extrabold text-ink">{title}</h1>
        <p className="mt-2 text-xs leading-relaxed text-muted">{description}</p>
        {requestId ? (
          <div className="mt-4 rounded-sm border border-line bg-surface-alt px-3 py-2 font-mono text-xs text-ink">
            {t('common.requestId')}: <span data-testid="error-request-id">{requestId}</span>
          </div>
        ) : null}
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
          {onRetry ? (
            <Button variant="primary" icon="refresh" onClick={onRetry}>
              {t('common.retry')}
            </Button>
          ) : null}
          {extraAction}
          <Link to="/">
            <Button variant="secondary" icon="home">
              {t('common.backHome')}
            </Button>
          </Link>
        </div>
      </Card>
    </div>
  );
}

export function ForbiddenPage() {
  const { t } = useTranslation();
  return (
    <StatusScreen
      icon="shield"
      title={t('errors.forbiddenTitle')}
      description={t('errors.forbiddenBody')}
    />
  );
}

export function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <StatusScreen
      icon="search"
      title={t('errors.notFoundTitle')}
      description={t('errors.notFoundBody')}
    />
  );
}

export function ServerErrorPage({
  requestId,
  onRetry,
}: {
  requestId?: string;
  onRetry?: () => void;
}) {
  const { t } = useTranslation();
  const location = useLocation();
  const stateReqId = (location.state as { requestId?: string } | null)?.requestId;
  return (
    <StatusScreen
      icon="alert"
      title={t('errors.serverErrorTitle')}
      description={t('errors.serverErrorBody')}
      requestId={requestId ?? stateReqId}
      onRetry={onRetry ?? (() => window.location.reload())}
    />
  );
}

export function OfflinePage() {
  const { t } = useTranslation();
  return (
    <StatusScreen
      icon="wifiOff"
      title={t('errors.offlineTitle')}
      description={t('errors.offlineBody')}
      onRetry={() => window.location.reload()}
      extraAction={
        <Link to="/app/retailer/pos">
          <Button variant="soft" icon="scan">
            {t('nav.pos')}
          </Button>
        </Link>
      }
    />
  );
}

export function MaintenancePage() {
  const { t } = useTranslation();
  return (
    <StatusScreen
      icon="clock"
      title={t('errors.maintenanceTitle')}
      description={t('errors.maintenanceBody')}
    />
  );
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class AppErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // F60 — Report sanitized error + requestId to telemetry without leaking stack traces in UI.
    captureClientException(error, {
      requestId: error instanceof ApiClientError ? error.requestId : undefined,
      context: { componentStack: info.componentStack ?? '' },
    });
  }

  render() {
    if (this.state.error) {
      const reqId =
        this.state.error instanceof ApiClientError ? this.state.error.requestId : undefined;
      return (
        <ServerErrorPage
          requestId={reqId}
          onRetry={() => {
            this.setState({ error: null });
          }}
        />
      );
    }
    return this.props.children;
  }
}
