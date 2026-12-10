import {
  COMPANY_CAPABILITIES,
  COMPANY_PROFILE_LIMITS,
  type CompanyProfileGroup,
  findCompanyProfileProblems,
  normalizeCompanyProfileGroups,
  pruneCompanyProfileGroups,
} from '@cvc/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Icon } from '@/components/icons/Icon';
import {
  Button,
  Card,
  CardHeader,
  Checkbox,
  Input,
  Notice,
  Textarea,
  useToast,
} from '@/components/ui';
import { resolvePublicMediaUrl } from '@/features/public/api';
import {
  buildEditorGroups,
  capabilityLabel,
  fieldLabel,
  sectionTitle,
} from '@/features/public/company-profile-ui';
import { ApiClientError } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { uploadPlatformFile } from '@/lib/files-upload';

import { supplierApi, type SupplierStorefrontView } from '../api';

type AttachmentInfo = { s3Key?: string; mime: string; name?: string };

/**
 * H2 — Supplier "Hồ sơ công ty" editor (client design page 6).
 * Seven standard sections with optional extra fields ("+ Thêm thông tin"),
 * free-form extra sections ("+ Thêm mục mới"), up to 5 images/PDFs per section,
 * capability chips and factory video / 360° links. Empty items are hidden on
 * the public profile; a live store's edits go to the draft awaiting CVC review.
 */
export function CompanyProfileEditor({ store }: { store: SupplierStorefrontView }) {
  const { t } = useTranslation();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const [groups, setGroups] = useState<CompanyProfileGroup[]>([]);
  const [capabilities, setCapabilities] = useState<string[]>([]);
  const [videoUrl, setVideoUrl] = useState('');
  const [tourUrl, setTourUrl] = useState('');
  const [attachments, setAttachments] = useState<Record<string, AttachmentInfo>>({});
  const [uploadingGroup, setUploadingGroup] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showProblems, setShowProblems] = useState(false);

  useEffect(() => {
    setGroups(buildEditorGroups(normalizeCompanyProfileGroups(store.profileGroups), t));
    setCapabilities(store.capabilities ?? []);
    setVideoUrl(store.videoUrl ?? '');
    setTourUrl(store.tour360Url ?? '');
    setAttachments(store.profileAttachments ?? {});
    // Re-seed only when the server copy changes, not on every translation tick.
  }, [store.updatedAt, store.id]);

  const problems = useMemo(() => findCompanyProfileProblems(groups), [groups]);
  const problemAt = (groupIndex: number, fieldIndex?: number) =>
    showProblems &&
    problems.some((p) => p.groupIndex === groupIndex && p.fieldIndex === fieldIndex);

  const updateGroup = (index: number, patch: (group: CompanyProfileGroup) => CompanyProfileGroup) =>
    setGroups((prev) => prev.map((group, i) => (i === index ? patch(group) : group)));

  const saveMutation = useMutation({
    mutationFn: () =>
      supplierApi.updateStorefront({
        capabilities,
        profileGroups: groups,
        videoUrl: videoUrl.trim() || null,
        tour360Url: tourUrl.trim() || null,
      }),
    onSuccess: () => {
      setError(null);
      setShowProblems(false);
      pushToast(t('companyProfile.editor.savedToast'));
      void queryClient.invalidateQueries({ queryKey: ['supplier', 'storefront'] });
    },
    onError: (err) => {
      setError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const handleSave = () => {
    if (problems.length) {
      setShowProblems(true);
      setError(
        problems[0]!.code === 'GROUP_TITLE_REQUIRED'
          ? t('companyProfile.editor.sectionTitleRequired')
          : t('companyProfile.editor.fieldLabelRequired'),
      );
      return;
    }
    saveMutation.mutate();
  };

  const handleUpload = async (groupIndex: number, file: File) => {
    const isPdf = file.type === 'application/pdf';
    if (!isPdf && !/^image\/(jpeg|png|webp)$/.test(file.type)) {
      setError(t('companyProfile.editor.addAttachment'));
      return;
    }
    setUploadingGroup(groupIndex);
    setError(null);
    try {
      const uploaded = await uploadPlatformFile(file, isPdf ? 'store_doc' : 'store_image');
      setAttachments((prev) => ({
        ...prev,
        [uploaded.fileId]: { mime: uploaded.mime, name: uploaded.name },
      }));
      updateGroup(groupIndex, (group) => ({
        ...group,
        attachmentFileIds: [...group.attachmentFileIds, uploaded.fileId].slice(
          0,
          COMPANY_PROFILE_LIMITS.maxAttachmentsPerGroup,
        ),
      }));
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    } finally {
      setUploadingGroup(null);
    }
  };

  const previewGroups = pruneCompanyProfileGroups(groups);

  return (
    <div className="space-y-6" data-testid="company-profile-editor">
      <Card className="space-y-3">
        <CardHeader title={t('companyProfile.editor.heading')} />
        <p className="text-xs text-muted">{t('companyProfile.editor.intro')}</p>
        {error ? <Notice variant="danger">{error}</Notice> : null}
      </Card>

      <Card className="space-y-3">
        <CardHeader title={t('companyProfile.editor.capabilitiesHeading')} />
        <div className="flex flex-wrap gap-4">
          {COMPANY_CAPABILITIES.map((cap) => (
            <Checkbox
              key={cap}
              label={capabilityLabel(t, cap)}
              checked={capabilities.includes(cap)}
              onChange={(e) =>
                setCapabilities((prev) =>
                  e.target.checked ? [...prev, cap] : prev.filter((c) => c !== cap),
                )
              }
            />
          ))}
        </div>
      </Card>

      <Card className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <CardHeader title={t('companyProfile.editor.linksHeading')} />
        </div>
        <label className="block text-xs font-bold text-ink">
          {t('companyProfile.editor.videoUrl')}
          <Input
            type="url"
            value={videoUrl}
            placeholder="https://"
            onChange={(e) => setVideoUrl(e.target.value)}
            className="mt-1"
          />
        </label>
        <label className="block text-xs font-bold text-ink">
          {t('companyProfile.editor.tourUrl')}
          <Input
            type="url"
            value={tourUrl}
            placeholder="https://"
            onChange={(e) => setTourUrl(e.target.value)}
            className="mt-1"
          />
        </label>
      </Card>

      {groups.map((group, gi) => (
        <fieldset
          key={`${group.key ?? 'custom'}-${gi}`}
          data-testid="profile-editor-group"
          className="space-y-3 rounded-lg border border-line bg-surface p-4"
        >
          <legend className="px-1 text-sm font-extrabold text-ink">
            {group.key ? sectionTitle(t, group) : t('companyProfile.editor.customSection')}
          </legend>

          {!group.key ? (
            <label className="block text-xs font-bold text-ink">
              {t('companyProfile.editor.sectionTitle')}
              <Input
                value={group.title}
                maxLength={COMPANY_PROFILE_LIMITS.titleMax}
                aria-invalid={problemAt(gi)}
                onChange={(e) => updateGroup(gi, (g) => ({ ...g, title: e.target.value }))}
                className={cn('mt-1', problemAt(gi) && 'border-danger')}
              />
            </label>
          ) : null}

          <div className="space-y-3">
            {group.fields.map((field, fi) => (
              <div
                key={`${field.key ?? 'f'}-${fi}`}
                className="grid grid-cols-1 gap-2 rounded-md border border-line/70 p-3 md:grid-cols-[220px_minmax(0,1fr)_auto]"
              >
                {field.key ? (
                  <div className="text-xs font-bold text-ink">
                    {t('companyProfile.editor.fieldLabel')}
                    <div className="mt-1 rounded-md bg-surface-alt px-3 py-2 text-sm font-normal">
                      {fieldLabel(t, field)}
                    </div>
                  </div>
                ) : (
                  <label className="block text-xs font-bold text-ink">
                    {t('companyProfile.editor.fieldLabel')}
                    <Input
                      value={field.label}
                      maxLength={COMPANY_PROFILE_LIMITS.labelMax}
                      aria-invalid={problemAt(gi, fi)}
                      data-testid="profile-field-label"
                      onChange={(e) =>
                        updateGroup(gi, (g) => ({
                          ...g,
                          fields: g.fields.map((f, i) =>
                            i === fi ? { ...f, label: e.target.value } : f,
                          ),
                        }))
                      }
                      className={cn('mt-1', problemAt(gi, fi) && 'border-danger')}
                    />
                  </label>
                )}
                <label className="block text-xs font-bold text-ink">
                  {field.key ? fieldLabel(t, field) : t('companyProfile.editor.fieldValue')}
                  <Textarea
                    rows={2}
                    value={field.value}
                    maxLength={COMPANY_PROFILE_LIMITS.valueMax}
                    data-testid="profile-field-value"
                    onChange={(e) =>
                      updateGroup(gi, (g) => ({
                        ...g,
                        fields: g.fields.map((f, i) =>
                          i === fi ? { ...f, value: e.target.value } : f,
                        ),
                      }))
                    }
                    className="mt-1"
                  />
                </label>
                {!field.key ? (
                  <div className="flex items-end">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        updateGroup(gi, (g) => ({
                          ...g,
                          fields: g.fields.filter((_, i) => i !== fi),
                        }))
                      }
                    >
                      {t('companyProfile.editor.removeField')}
                    </Button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>

          <div className="space-y-2">
            <div className="text-xs font-bold text-ink">
              {t('companyProfile.editor.attachments', {
                count: group.attachmentFileIds.length,
                max: COMPANY_PROFILE_LIMITS.maxAttachmentsPerGroup,
              })}
            </div>
            <div className="flex flex-wrap gap-2">
              {group.attachmentFileIds.map((fileId) => {
                const info = attachments[fileId];
                const src = info?.s3Key ? resolvePublicMediaUrl(info.s3Key, fileId) : null;
                return (
                  <div
                    key={fileId}
                    className="flex items-center gap-2 rounded-md border border-line bg-surface-alt p-1.5 pr-2 text-[11px]"
                  >
                    {src && info?.mime.startsWith('image/') ? (
                      <img src={src} alt="" className="h-10 w-10 rounded object-cover" />
                    ) : (
                      <Icon name="file" size={16} className="text-muted" />
                    )}
                    <span className="max-w-[140px] truncate">{info?.name ?? fileId.slice(-6)}</span>
                    <button
                      type="button"
                      onClick={() =>
                        updateGroup(gi, (g) => ({
                          ...g,
                          attachmentFileIds: g.attachmentFileIds.filter((id) => id !== fileId),
                        }))
                      }
                      aria-label={t('companyProfile.editor.removeAttachment')}
                      className="text-muted hover:text-danger"
                    >
                      <Icon name="close" size={14} />
                    </button>
                  </div>
                );
              })}
              {group.attachmentFileIds.length < COMPANY_PROFILE_LIMITS.maxAttachmentsPerGroup ? (
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-dashed border-line px-3 py-2 text-[11px] font-semibold text-muted hover:border-teal hover:text-teal">
                  <Icon name="upload" size={14} />
                  {uploadingGroup === gi ? '…' : t('companyProfile.editor.addAttachment')}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,application/pdf"
                    className="sr-only"
                    disabled={uploadingGroup !== null}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) void handleUpload(gi, file);
                    }}
                  />
                </label>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap gap-2 border-t border-line pt-3">
            <Button
              variant="secondary"
              size="sm"
              data-testid="profile-add-field"
              disabled={group.fields.length >= COMPANY_PROFILE_LIMITS.maxFieldsPerGroup}
              onClick={() =>
                updateGroup(gi, (g) => ({
                  ...g,
                  fields: [...g.fields, { label: '', value: '' }],
                }))
              }
            >
              {t('companyProfile.editor.addField')}
            </Button>
            {!group.key ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setGroups((prev) => prev.filter((_, i) => i !== gi))}
              >
                {t('companyProfile.editor.removeSection')}
              </Button>
            ) : null}
          </div>
        </fieldset>
      ))}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button
          variant="secondary"
          data-testid="profile-add-section"
          disabled={groups.length >= COMPANY_PROFILE_LIMITS.maxGroups}
          onClick={() =>
            setGroups((prev) => [
              ...prev,
              { title: '', fields: [{ label: '', value: '' }], attachmentFileIds: [] },
            ])
          }
        >
          {t('companyProfile.editor.addSection')}
        </Button>
        <Button
          onClick={handleSave}
          loading={saveMutation.isPending}
          data-testid="profile-save"
          icon="check"
        >
          {t('companyProfile.editor.saveProfile')}
        </Button>
      </div>

      <Card className="space-y-3">
        <CardHeader title={t('supplier.storefront.tabPreview')} />
        <CompanyProfilePreview
          groups={previewGroups}
          capabilities={capabilities}
          attachments={attachments}
        />
      </Card>
    </div>
  );
}

/** Read-only rendering identical to the public profile (empty items hidden). */
export function CompanyProfilePreview({
  groups,
  capabilities,
  attachments,
}: {
  groups: CompanyProfileGroup[];
  capabilities: string[];
  attachments: Record<string, AttachmentInfo>;
}) {
  const { t } = useTranslation();
  const visible = pruneCompanyProfileGroups(groups);
  if (!visible.length && !capabilities.length) {
    return <p className="text-xs text-muted">{t('companyProfile.editor.previewEmpty')}</p>;
  }
  return (
    <div className="space-y-4" data-testid="company-profile-preview">
      {capabilities.length ? (
        <div className="flex flex-wrap gap-1.5">
          {capabilities.map((cap) => (
            <span
              key={cap}
              className="rounded-full border border-teal/30 bg-mint px-2.5 py-1 text-xs font-semibold text-teal"
            >
              {capabilityLabel(t, cap)}
            </span>
          ))}
        </div>
      ) : null}
      {visible.map((group, gi) => (
        <div key={`${group.key ?? group.title}-${gi}`} className="space-y-1.5">
          <h3 className="text-sm font-extrabold text-ink">{sectionTitle(t, group)}</h3>
          {group.fields.length ? (
            <dl className="divide-y divide-line rounded-md border border-line text-[13px]">
              {group.fields.map((field, fi) => (
                <div key={fi} className="grid grid-cols-1 gap-1 px-3 py-2 sm:grid-cols-3">
                  <dt className="font-semibold text-muted">{fieldLabel(t, field)}</dt>
                  <dd className="whitespace-pre-line text-ink sm:col-span-2">{field.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {group.attachmentFileIds.length ? (
            <div className="flex flex-wrap gap-2 text-[11px] text-muted">
              {group.attachmentFileIds.map((id, ai) => (
                <span
                  key={id}
                  className="inline-flex items-center gap-1 rounded border border-line px-2 py-1"
                >
                  <Icon name="file" size={12} />
                  {attachments[id]?.name ?? t('companyProfile.profile.attachment', { n: ai + 1 })}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );
}
