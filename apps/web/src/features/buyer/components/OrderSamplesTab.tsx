import { SAMPLE_STOP_SUGGESTIONS } from '@cvc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  FileUpload,
  FormField,
  Notice,
  StatusBadge,
  Stepper,
  Textarea,
  useToast,
} from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';
import { getPrivateFileDownloadLink, uploadPlatformFile } from '@/lib/files-upload';
import { formatDateTime } from '@/lib/format';

import { buyerApi, type SampleRecord } from '../api';

export function OrderSamplesTab({
  orderId,
  orderStatus,
  initialSamples,
}: {
  orderId: string;
  orderStatus: string;
  initialSamples: SampleRecord[];
}) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const [requestNote, setRequestNote] = useState('');
  const [revisingSampleId, setRevisingSampleId] = useState<string | null>(null);
  const [reviseNote, setReviseNote] = useState('');
  const [reviseEvidenceId, setReviseEvidenceId] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [actionError, setActionError] = useState<ApiClientError | null>(null);

  const samplesQuery = useQuery({
    queryKey: ['buyer', 'order', orderId, 'samples'],
    queryFn: ({ signal }) => buyerApi.listOrderSamples(orderId, signal),
    initialData: initialSamples,
  });

  const samples: SampleRecord[] = Array.isArray(samplesQuery.data)
    ? samplesQuery.data
    : (samplesQuery.data?.items ?? initialSamples);

  const refreshAll = () => {
    void samplesQuery.refetch();
    void queryClient.invalidateQueries({ queryKey: ['buyer', 'order', orderId] });
  };

  const requestMutation = useMutation({
    mutationFn: () =>
      buyerApi.requestSample(orderId, {
        note: requestNote.trim() ? requestNote.trim() : undefined,
      }),
    onSuccess: () => {
      setRequestNote('');
      setActionError(null);
      refreshAll();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setActionError(err);
    },
  });

  const receiveMutation = useMutation({
    mutationFn: (sampleId: string) => buyerApi.receiveSample(sampleId),
    onSuccess: () => {
      setActionError(null);
      refreshAll();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setActionError(err);
    },
  });

  const approveMutation = useMutation({
    mutationFn: (sampleId: string) => buyerApi.approveSample(sampleId),
    onSuccess: () => {
      setActionError(null);
      pushToast(t('buyer.samples.approveAction'));
      refreshAll();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setActionError(err);
    },
  });

  const reviseMutation = useMutation({
    mutationFn: (sampleId: string) =>
      buyerApi.reviseSample(sampleId, {
        note: reviseNote.trim(),
        evidenceFileObjectId: reviseEvidenceId ?? undefined,
      }),
    onSuccess: () => {
      setRevisingSampleId(null);
      setReviseNote('');
      setReviseEvidenceId(null);
      setActionError(null);
      refreshAll();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setActionError(err);
    },
  });

  const handleOpenSampleMedia = async (fileObjectId: string) => {
    try {
      const link = await getPrivateFileDownloadLink(fileObjectId);
      window.open(link.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      if (err instanceof ApiClientError) setActionError(err);
    }
  };

  const handleUploadReviseEvidence = async (file: File) => {
    setUploadProgress(10);
    try {
      const uploaded = await uploadPlatformFile(file, 'general', (pct) => setUploadProgress(pct));
      setReviseEvidenceId(uploaded.fileId);
    } catch (err) {
      if (err instanceof ApiClientError) setActionError(err);
    } finally {
      setUploadProgress(null);
    }
  };

  const canRequestNewSample = orderStatus === 'SAMPLING' || orderStatus === 'NEGOTIATING';

  return (
    <div className="space-y-6">
      {actionError ? <Notice variant="danger">{actionError.message}</Notice> : null}

      {canRequestNewSample ? (
        <Card className="space-y-3">
          <CardHeader title={t('buyer.samples.requestTitle')} />
          <FormField label={t('buyer.samples.requestNoteLabel')}>
            {(props) => (
              <Textarea
                {...props}
                rows={2}
                value={requestNote}
                onChange={(e) => setRequestNote(e.target.value)}
                placeholder={t('buyer.samples.requestNotePlaceholder')}
              />
            )}
          </FormField>
          <div>
            <Button
              size="sm"
              loading={requestMutation.isPending}
              onClick={() => requestMutation.mutate()}
            >
              {t('buyer.samples.requestAction')}
            </Button>
          </div>
        </Card>
      ) : null}

      {samples.length === 0 ? (
        <EmptyState title={t('buyer.samples.emptyTitle')} />
      ) : (
        <div className="space-y-5">
          {samples.map((sample, idx) => {
            const isApproved = sample.status === 'APPROVED';
            const canReceive = sample.status === 'SENT' || sample.status === 'IN_TRANSIT';
            // F24 DoD: once APPROVED, no revise/approve buttons are rendered!
            const canApproveOrRevise =
              !isApproved &&
              (sample.status === 'DELIVERED' ||
                sample.status === 'UPLOADED' ||
                sample.status === 'IN_TRANSIT' ||
                sample.status === 'SENT');

            const completedStopsCount = sample.stops?.length ?? 0;
            const sampleMilestoneSteps = SAMPLE_STOP_SUGGESTIONS.map((s, sIdx) => ({
              key: s.code,
              label: s.label,
              state: (isApproved || sIdx < completedStopsCount
                ? 'done'
                : sIdx === completedStopsCount && sample.carrier
                  ? 'current'
                  : 'pending') as 'done' | 'current' | 'pending',
            }));

            return (
              <Card key={sample.id} className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <Badge tone="teal">
                      {t('buyer.samples.roundBadge', {
                        round: sample.round ?? samples.length - idx,
                      })}
                    </Badge>
                    <StatusBadge status={sample.status} />
                  </div>

                  {sample.photoFileObjectId ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void handleOpenSampleMedia(sample.photoFileObjectId!)}
                    >
                      {t('buyer.samples.downloadSampleMedia')}
                    </Button>
                  ) : null}
                </div>

                {sample.note ? (
                  <p className="rounded-md bg-surface-alt p-3 text-xs text-ink">{sample.note}</p>
                ) : null}

                {sample.carrier && sample.trackingNo ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line p-3 text-xs">
                    <span className="font-semibold text-ink">
                      {t('buyer.samples.carrierInfo', {
                        carrier: sample.carrier,
                        trackingNo: sample.trackingNo,
                      })}
                    </span>
                    {sample.trackingUrl ? (
                      <a
                        href={sample.trackingUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-bold text-teal hover:underline"
                      >
                        {t('buyer.samples.openTrackingLink')} ↗
                      </a>
                    ) : null}
                  </div>
                ) : null}

                {/* 4-step sampleStops stepper */}
                <div>
                  <div className="text-xs font-bold text-ink">
                    {t('buyer.samples.stopsHeading')}
                  </div>
                  <Stepper
                    steps={sampleMilestoneSteps}
                    ariaLabel={t('buyer.samples.stopsHeading')}
                  />
                  {sample.stops && sample.stops.length > 0 ? (
                    <ul className="mt-2 space-y-1.5 text-xs text-muted">
                      {sample.stops.map((stop) => (
                        <li key={stop.id} className="flex flex-wrap justify-between gap-2">
                          <span className="text-ink">
                            {stop.description}
                            {stop.location ? ` (${stop.location})` : ''}
                          </span>
                          <span>{formatDateTime(stop.occurredAt, i18n.language)}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-muted">{t('buyer.samples.stopsEmpty')}</p>
                  )}
                </div>

                {isApproved ? (
                  <Notice variant="info">{t('buyer.samples.approvedLockedNote')}</Notice>
                ) : (
                  <div className="space-y-3 border-t border-line pt-3">
                    <div className="flex flex-wrap items-center gap-2.5">
                      {canReceive ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={receiveMutation.isPending}
                          onClick={() => receiveMutation.mutate(sample.id)}
                        >
                          {t('buyer.samples.receiveAction')}
                        </Button>
                      ) : null}

                      {canApproveOrRevise ? (
                        <>
                          <Button
                            size="sm"
                            loading={approveMutation.isPending}
                            onClick={() => approveMutation.mutate(sample.id)}
                          >
                            {t('buyer.samples.approveAction')}
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              setRevisingSampleId((curr) => (curr === sample.id ? null : sample.id))
                            }
                          >
                            {t('buyer.samples.reviseAction')}
                          </Button>
                        </>
                      ) : null}
                    </div>

                    {revisingSampleId === sample.id ? (
                      <div className="space-y-3 rounded-md border border-line bg-surface-alt/50 p-3.5">
                        <FormField label={t('buyer.samples.reviseReasonLabel')} required>
                          {(props) => (
                            <Textarea
                              {...props}
                              rows={3}
                              value={reviseNote}
                              onChange={(e) => setReviseNote(e.target.value)}
                              placeholder={t('buyer.samples.reviseReasonPlaceholder')}
                            />
                          )}
                        </FormField>

                        <FileUpload
                          label={t('buyer.samples.reviseEvidenceLabel')}
                          accept="image/jpeg,image/png,image/webp,application/pdf"
                          progress={uploadProgress}
                          onSelectFile={(file) => void handleUploadReviseEvidence(file)}
                        />

                        <div className="flex justify-end gap-2">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setRevisingSampleId(null)}
                          >
                            {t('common.cancel')}
                          </Button>
                          <Button
                            size="sm"
                            disabled={!reviseNote.trim()}
                            loading={reviseMutation.isPending}
                            onClick={() => reviseMutation.mutate(sample.id)}
                          >
                            {t('buyer.samples.reviseAction')}
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
