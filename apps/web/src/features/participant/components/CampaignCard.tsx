import { Currency } from '@cvc/shared';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';

import { Icon } from '@/components/icons/Icon';
import { Badge, Button, Card, Progress, StatusBadge } from '@/components/ui';
import { resolvePublicMediaUrl } from '@/features/public/api';
import { cn } from '@/lib/cn';
import { formatDateTime, formatMoney } from '@/lib/format';

import type { CampaignCardItem } from '../api';

export function CampaignCard({ campaign }: { campaign: CampaignCardItem }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();

  const isFull = Boolean(campaign.isFull || campaign.remaining <= 0);
  const isExpired = Boolean(
    campaign.isExpired ||
    (campaign.deadline && new Date(campaign.deadline).getTime() <= Date.now()),
  );
  const canJoin = campaign.registrationOpen && !isFull && !isExpired;

  const pct =
    campaign.progressPercent ??
    (campaign.capacity > 0
      ? Math.min(100, Math.round((campaign.committed / campaign.capacity) * 100))
      : 0);

  const imgSrc = resolvePublicMediaUrl(campaign.coverS3Key ?? null);
  const minEntry =
    campaign.minEntryAmount ??
    (campaign.costPrice ? campaign.costPrice * (campaign.minUnits ?? 1) : null);

  const statusTone = canJoin ? 'teal' : isFull ? 'orange' : 'gray';
  const statusBadgeText = canJoin
    ? t('participant.campaigns.badgeOpen')
    : isFull
      ? t('participant.campaigns.badgeFull')
      : isExpired
        ? t('participant.campaigns.badgeExpired')
        : t('participant.campaigns.badgeClosed');

  const progressText = t('participant.campaigns.progressLabel', {
    committed: campaign.committed,
    capacity: campaign.capacity,
    percent: pct,
  });

  const detailUrl = `/app/participant/campaigns/${encodeURIComponent(campaign.id)}`;

  return (
    <Card
      className={cn(
        'flex h-full flex-col justify-between gap-4 p-4 transition',
        !canJoin && 'opacity-85',
      )}
    >
      <div className="space-y-3.5">
        <div className="relative overflow-hidden rounded-md border border-line bg-surface-alt">
          {imgSrc ? (
            <img
              src={imgSrc}
              alt={campaign.name}
              loading="lazy"
              decoding="async"
              className="aspect-[16/9] w-full object-cover"
            />
          ) : (
            <div className="flex aspect-[16/9] w-full flex-col items-center justify-center gap-1.5 text-muted">
              <Icon name="box" size={28} className="text-teal/80" />
              <span className="font-mono text-[11px]">{campaign.stage}</span>
            </div>
          )}
          <div className="absolute top-2.5 left-2.5 flex flex-wrap gap-1.5">
            <Badge tone={statusTone}>{statusBadgeText}</Badge>
            <StatusBadge
              status={campaign.stage}
              label={t(`participant.stages.${campaign.stage}`)}
            />
          </div>
        </div>

        <div>
          <h2 className="line-clamp-2 text-sm font-bold text-ink">
            <Link to={detailUrl} className="hover:text-teal hover:underline">
              {campaign.name}
            </Link>
          </h2>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-ink">
            <span>{progressText}</span>
          </div>
          <Progress value={pct} max={100} label={progressText} />
        </div>

        <dl className="grid grid-cols-2 gap-2.5 rounded-md border border-line/80 bg-surface-alt/50 p-3 text-xs">
          <div>
            <dt className="text-[11px] text-muted">{t('participant.campaigns.minEntryLabel')}</dt>
            <dd className="mt-0.5 font-bold text-teal">
              {minEntry !== null
                ? formatMoney(String(minEntry), Currency.VND, i18n.language)
                : formatMoney(String(campaign.retailPrice), Currency.VND, i18n.language)}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] text-muted">{t('participant.campaigns.deadlineLabel')}</dt>
            <dd className="mt-0.5 font-semibold text-ink">
              {campaign.deadline
                ? formatDateTime(campaign.deadline, i18n.language)
                : t('participant.campaigns.noDeadline')}
            </dd>
          </div>
        </dl>
      </div>

      <div className="space-y-2 border-t border-line pt-3">
        {canJoin ? (
          <Button
            size="sm"
            className="w-full"
            iconRight="arrow"
            onClick={() => navigate(detailUrl)}
          >
            {t('participant.campaigns.joinAction')}
          </Button>
        ) : (
          <div className="space-y-1.5">
            <Button size="sm" variant="secondary" className="w-full" disabled>
              {statusBadgeText}
            </Button>
            <Link
              to={detailUrl}
              className="block text-center text-[11px] font-semibold text-teal hover:underline"
            >
              {t('participant.campaigns.closedAction')}
            </Link>
          </div>
        )}
      </div>
    </Card>
  );
}
