import { normalizeCnSourcingChannels } from '@cvc/shared';
import { useTranslation } from 'react-i18next';

export function QuoteSource({ channel, note }: { channel?: string | null; note?: string | null }) {
  const { t } = useTranslation();
  const [source] = normalizeCnSourcingChannels([channel]);
  return (
    <div className="mt-1 break-words text-xs text-muted">
      <strong>
        {source ? t(`cnSourcing.channel${source}`) : t('cnSourcing.unconfirmedSource')}
      </strong>
      {source && note && <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{note}</p>}
    </div>
  );
}
