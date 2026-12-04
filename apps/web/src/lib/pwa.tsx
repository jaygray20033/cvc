import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function registerServiceWorker(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  if (!import.meta.env.PROD) return;

  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}

export function PwaInstallBanner() {
  const { t } = useTranslation();
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  if (!deferred || dismissed) return null;

  return (
    <div
      role="region"
      aria-label="PWA"
      className="border-t border-line bg-surface px-4 py-3 shadow-elevated"
    >
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
        <span className="text-xs font-medium text-ink">{t('pwa.installPrompt')}</span>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => setDismissed(true)}>
            {t('pwa.dismissAction')}
          </Button>
          <Button
            variant="primary"
            size="sm"
            icon="smartphone"
            onClick={() => {
              void deferred.prompt().finally(() => setDeferred(null));
            }}
          >
            {t('pwa.installAction')}
          </Button>
        </div>
      </div>
    </div>
  );
}
