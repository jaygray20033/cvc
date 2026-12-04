import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';

import {
  AsyncStateView,
  Button,
  Card,
  CardHeader,
  FileUpload,
  FormField,
  Input,
  Notice,
  StatusBadge,
  useToast,
} from '@/components/ui';
import { useAuth } from '@/features/auth/AuthContext';

import { accountApi, type KycDocType } from '../api';

const cccdSchema = z.object({
  cccdNumber: z
    .string()
    .trim()
    .regex(/^[0-9]{12}$/),
});

export default function KycPage() {
  const { t } = useTranslation();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const { refreshIdentity } = useAuth();
  const [uploadProgress, setUploadProgress] = useState<Partial<Record<KycDocType, number>>>({});

  const kycQuery = useQuery({
    queryKey: ['me', 'kyc'],
    queryFn: ({ signal }) => accountApi.listKyc(signal),
  });

  const slaQuery = useQuery({
    queryKey: ['me', 'kyc', 'sla'],
    queryFn: ({ signal }) => accountApi.getKycSla(signal),
  });

  const cccdForm = useForm<z.infer<typeof cccdSchema>>({
    resolver: zodResolver(cccdSchema),
    defaultValues: { cccdNumber: '' },
  });

  const saveCccd = useMutation({
    mutationFn: (values: z.infer<typeof cccdSchema>) => accountApi.submitCccd(values.cccdNumber),
    onSuccess: () => {
      cccdForm.reset({ cccdNumber: '' });
      pushToast(t('kyc.cccdSaved'));
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : t('errors.unexpectedError'), 'error');
    },
  });

  const uploadDoc = useMutation({
    mutationFn: async ({
      docType,
      file,
      label,
    }: {
      docType: KycDocType;
      file: File;
      label: string;
    }) => {
      setUploadProgress((p) => ({ ...p, [docType]: 5 }));
      const res = await accountApi.uploadKycDocument(docType, file, (pct) => {
        setUploadProgress((p) => ({ ...p, [docType]: pct }));
      });
      return { res, label };
    },
    onSuccess: async ({ label }, vars) => {
      setUploadProgress((p) => ({ ...p, [vars.docType]: undefined }));
      await queryClient.invalidateQueries({ queryKey: ['me', 'kyc'] });
      await refreshIdentity();
      pushToast(t('kyc.uploadSuccess', { doc: label }));
    },
    onError: (err, vars) => {
      setUploadProgress((p) => ({ ...p, [vars.docType]: undefined }));
      pushToast(err instanceof Error ? err.message : t('errors.unexpectedError'), 'error');
    },
  });

  const latest = kycQuery.data?.[0];
  const statusLabelMap: Record<string, string> = {
    PENDING: t('kyc.statusPending'),
    NEED_MORE: t('kyc.statusNeedMore'),
    APPROVED: t('kyc.statusApproved'),
    REJECTED: t('kyc.statusRejected'),
  };

  const docCards: Array<{
    type: KycDocType;
    label: string;
    capture?: 'user' | 'environment';
  }> = [
    { type: 'CCCD_FRONT', label: t('kyc.docFront'), capture: 'environment' },
    { type: 'CCCD_BACK', label: t('kyc.docBack'), capture: 'environment' },
    { type: 'PORTRAIT', label: t('kyc.docPortrait'), capture: 'user' },
    { type: 'BUSINESS_REG', label: t('kyc.docBusinessReg') },
    { type: 'AUTHORIZATION', label: t('kyc.docAuthorization') },
  ];

  const handleOpenDocument = async (docId: string) => {
    try {
      const link = await accountApi.getKycDownloadLink(docId);
      window.open(link.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : t('errors.unexpectedError'), 'error');
    }
  };

  return (
    <AsyncStateView
      isLoading={kycQuery.isLoading}
      error={kycQuery.error}
      onRetry={() => void kycQuery.refetch()}
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-extrabold">{t('kyc.title')}</h1>
            <p className="mt-1 text-xs text-muted">{t('kyc.subtitle')}</p>
          </div>
          {latest ? (
            <StatusBadge
              status={latest.status}
              label={statusLabelMap[latest.status] ?? latest.status}
            />
          ) : null}
        </div>

        {slaQuery.data?.slaHours ? (
          <Notice variant="info">{t('kyc.slaNotice', { hours: slaQuery.data.slaHours })}</Notice>
        ) : null}

        {latest && (latest.status === 'NEED_MORE' || latest.status === 'REJECTED') ? (
          <Notice
            variant={latest.status === 'REJECTED' ? 'danger' : 'warning'}
            title={statusLabelMap[latest.status]}
          >
            {latest.reason || latest.reviewNote
              ? t('kyc.reviewerReason', { reason: latest.reason ?? latest.reviewNote })
              : null}
          </Notice>
        ) : null}

        <Card>
          <CardHeader title={t('kyc.cccdSection')} />
          <form
            onSubmit={(e) => void cccdForm.handleSubmit((v) => saveCccd.mutate(v))(e)}
            className="flex flex-col gap-3 sm:flex-row sm:items-end"
            noValidate
          >
            <div className="flex-1">
              <FormField
                label={t('kyc.cccdLabel')}
                required
                error={cccdForm.formState.errors.cccdNumber ? t('common.required') : undefined}
              >
                {(props) => (
                  <Input
                    {...props}
                    {...cccdForm.register('cccdNumber')}
                    inputMode="numeric"
                    maxLength={12}
                    placeholder="012345678901"
                  />
                )}
              </FormField>
            </div>
            <Button type="submit" loading={saveCccd.isPending} icon="shield">
              {t('kyc.cccdSave')}
            </Button>
          </form>
        </Card>

        <Card>
          <CardHeader title={t('kyc.docsSection')} />

          {/* F6 — Photography guide for portrait holding CCCD */}
          <Notice variant="info" title={t('kyc.portraitGuideTitle')} className="mb-5">
            <ul className="mt-1 list-disc space-y-1 pl-4">
              <li>{t('kyc.portraitGuide1')}</li>
              <li>{t('kyc.portraitGuide2')}</li>
              <li>{t('kyc.portraitGuide3')}</li>
            </ul>
          </Notice>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {docCards.map((card) => {
              const existingDoc = latest?.documents.find((d) => d.type === card.type);
              return (
                <div
                  key={card.type}
                  className="flex flex-col justify-between gap-3 rounded-lg border border-line bg-surface-alt/40 p-4"
                >
                  <FileUpload
                    label={card.label}
                    capture={card.capture}
                    progress={uploadProgress[card.type] ?? null}
                    disabled={latest?.status === 'APPROVED'}
                    onSelectFile={(file) =>
                      uploadDoc.mutate({ docType: card.type, file, label: card.label })
                    }
                  />
                  {existingDoc ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      icon="download"
                      onClick={() => void handleOpenDocument(existingDoc.id)}
                    >
                      {t('kyc.viewUploaded')}
                    </Button>
                  ) : null}
                </div>
              );
            })}
          </div>
        </Card>
      </div>
    </AsyncStateView>
  );
}
