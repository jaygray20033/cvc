import { CAMPAIGN_STAGE_ORDER, type CampaignStageCode } from '@cvc/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button, Card, CardHeader, Notice, StatusBadge, Stepper } from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';
import { formatDateTime } from '@/lib/format';

import { type CampaignTimelineResponse, participantApi } from '../api';

export function CampaignSevenStageStepper({
  campaignId,
  currentStage,
  timeline,
  showReportDownloads = false,
}: {
  campaignId: string;
  currentStage: CampaignStageCode;
  timeline?: CampaignTimelineResponse | null;
  showReportDownloads?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const currentIdx = CAMPAIGN_STAGE_ORDER.indexOf(currentStage);

  const steps = CAMPAIGN_STAGE_ORDER.map((stage, idx) => {
    const state: 'done' | 'current' | 'pending' =
      idx < currentIdx ? 'done' : idx === currentIdx ? 'current' : 'pending';
    return {
      key: stage,
      label: t(`participant.stages.${stage}`),
      state,
    };
  });

  const rawSteps = timeline?.steps ?? timeline?.timeline ?? [];
  const flatLogs: Array<{
    id: string;
    stage: CampaignStageCode;
    note: string | null;
    occurredAt: string;
    files: Array<{ id: string; mime: string; sizeBytes: number }>;
  }> = [];

  if (timeline?.logs && timeline.logs.length > 0) {
    for (const lg of timeline.logs) {
      flatLogs.push({
        id: lg.id,
        stage: lg.stage,
        note: lg.note,
        occurredAt: lg.occurredAt,
        files: lg.files ?? [],
      });
    }
  } else {
    for (const st of rawSteps) {
      for (const lg of st.logs ?? []) {
        flatLogs.push({
          id: lg.id,
          stage: st.stage,
          note: lg.note,
          occurredAt: lg.occurredAt,
          files: lg.files ?? [],
        });
      }
    }
  }

  const handleDownloadFile = async (fileId: string) => {
    setDownloadError(null);
    try {
      const res = await participantApi.downloadCampaignReportFile(campaignId, fileId);
      window.open(res.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      if (err instanceof ApiClientError) {
        setDownloadError(err.message);
      }
    }
  };

  return (
    <Card className="space-y-4">
      <CardHeader title={t('participant.detail.timelineHeading')} />
      {downloadError ? <Notice variant="danger">{downloadError}</Notice> : null}

      <Stepper steps={steps} ariaLabel={t('participant.detail.timelineHeading')} />

      {flatLogs.length > 0 ? (
        <div className="space-y-2.5 border-t border-line pt-4">
          <h3 className="text-xs font-bold text-ink">
            {t('participant.container.stageReportsHeading')}
          </h3>
          <ul className="space-y-2">
            {flatLogs.map((log) => (
              <li
                key={log.id}
                className="flex flex-wrap items-start justify-between gap-2 rounded-md border border-line/80 bg-surface-alt/40 p-3 text-xs"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge status={log.stage} label={t(`participant.stages.${log.stage}`)} />
                    <span className="text-[11px] text-muted">
                      {formatDateTime(log.occurredAt, i18n.language)}
                    </span>
                  </div>
                  {log.note ? <p className="text-ink">{log.note}</p> : null}
                </div>

                {showReportDownloads && log.files.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {log.files.map((f) => (
                      <Button
                        key={f.id}
                        size="sm"
                        variant="secondary"
                        icon="download"
                        onClick={() => void handleDownloadFile(f.id)}
                      >
                        {t('participant.detail.downloadStageReport')}
                      </Button>
                    ))}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Card>
  );
}
