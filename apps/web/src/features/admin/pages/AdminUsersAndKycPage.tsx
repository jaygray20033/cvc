import { ADMIN_GROUPS, type AdminGroup, type Role, ROLE_VALUES } from '@cvc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';

import {
  AsyncStateView,
  Badge,
  Button,
  Card,
  Checkbox,
  Drawer,
  EmptyState,
  FormField,
  Input,
  Modal,
  Notice,
  Select,
  StatusBadge,
  Table,
  Tabs,
  Textarea,
  useToast,
} from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';
import { formatDateTime } from '@/lib/format';

import { adminApi, type AdminUserItem } from '../api';

export default function AdminUsersAndKycPage() {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const tab = (searchParams.get('tab') as 'users' | 'kyc') ?? 'users';
  const setTab = (next: string) => {
    const sp = new URLSearchParams(searchParams);
    sp.set('tab', next);
    setSearchParams(sp, { replace: true });
  };

  const [roleFilter, setRoleFilter] = useState('');
  const [qFilter, setQFilter] = useState('');
  const [pageError, setPageError] = useState<string | null>(null);

  // User action modals
  const [statusTarget, setStatusTarget] = useState<AdminUserItem | null>(null);
  const [lockReason, setLockReason] = useState('');
  const [roleTarget, setRoleTarget] = useState<AdminUserItem | null>(null);
  const [selectedRoles, setSelectedRoles] = useState<Role[]>([]);
  const [selectedGroups, setSelectedGroups] = useState<AdminGroup[]>([]);
  const [historyUserId, setHistoryUserId] = useState('');

  // KYC review drawer
  const [selectedKycId, setSelectedKycId] = useState('');
  const [zoomDocUrl, setZoomDocUrl] = useState<string | null>(null);
  const [kycReason, setKycReason] = useState('');
  const [checklist, setChecklist] = useState({
    imageClear: false,
    infoMatch: false,
    faceMatch: false,
    docValid: false,
    bankNameMatch: false,
  });

  const usersQuery = useQuery({
    queryKey: ['admin', 'users', roleFilter, qFilter],
    queryFn: ({ signal }) =>
      adminApi.listUsers({ role: roleFilter || undefined, q: qFilter || undefined }, signal),
  });

  const loginHistoryQuery = useQuery({
    queryKey: ['admin', 'user-login-history', historyUserId],
    queryFn: ({ signal }) => adminApi.getUserLoginHistory(historyUserId, signal),
    enabled: Boolean(historyUserId),
  });

  const kycQueueQuery = useQuery({
    queryKey: ['admin', 'kyc-queue'],
    queryFn: ({ signal }) => adminApi.listKycQueue('PENDING', signal),
  });

  const kycDetailQuery = useQuery({
    queryKey: ['admin', 'kyc-detail', selectedKycId],
    queryFn: ({ signal }) => adminApi.getKycDetail(selectedKycId, signal),
    enabled: Boolean(selectedKycId),
  });

  const updateStatusMutation = useMutation({
    mutationFn: () => {
      if (!statusTarget) throw new Error('Missing user');
      const nextStatus = statusTarget.status === 'DISABLED' ? 'ACTIVE' : 'DISABLED';
      return adminApi.updateUserStatus(statusTarget.id, {
        status: nextStatus,
        reason: lockReason.trim(),
      });
    },
    onSuccess: () => {
      setPageError(null);
      setStatusTarget(null);
      setLockReason('');
      pushToast(t('admin.users.statusUpdatedToast'));
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const updateRolesMutation = useMutation({
    mutationFn: () => {
      if (!roleTarget) throw new Error('Missing user');
      return adminApi.updateUserRoles(roleTarget.id, {
        roles: selectedRoles,
        adminGroups: selectedGroups,
      });
    },
    onSuccess: () => {
      setPageError(null);
      setRoleTarget(null);
      pushToast(t('admin.users.rolesUpdatedToast'));
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const approveKycMutation = useMutation({
    mutationFn: () => adminApi.approveKyc(selectedKycId, checklist),
    onSuccess: () => {
      setPageError(null);
      setSelectedKycId('');
      setZoomDocUrl(null);
      pushToast(t('admin.users.kycReviewedToast'));
      void queryClient.invalidateQueries({ queryKey: ['admin', 'kyc-queue'] });
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const rejectKycMutation = useMutation({
    mutationFn: () => adminApi.rejectKyc(selectedKycId, kycReason.trim()),
    onSuccess: () => {
      setPageError(null);
      setSelectedKycId('');
      setKycReason('');
      pushToast(t('admin.users.kycReviewedToast'));
      void queryClient.invalidateQueries({ queryKey: ['admin', 'kyc-queue'] });
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const needMoreKycMutation = useMutation({
    mutationFn: () => adminApi.requestMoreKyc(selectedKycId, kycReason.trim()),
    onSuccess: () => {
      setPageError(null);
      setSelectedKycId('');
      setKycReason('');
      pushToast(t('admin.users.kycReviewedToast'));
      void queryClient.invalidateQueries({ queryKey: ['admin', 'kyc-queue'] });
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const handleViewDocument = async (docId: string) => {
    try {
      const res = await adminApi.getKycDocumentZoomUrl(docId);
      setZoomDocUrl(res.url);
      void kycDetailQuery.refetch();
    } catch (err) {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    }
  };

  const allChecked = Object.values(checklist).every(Boolean);
  const kycDetail = kycDetailQuery.data;

  const usersPanel = (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField label={t('common.search')}>
            {(props) => (
              <Input
                {...props}
                value={qFilter}
                onChange={(e) => setQFilter(e.target.value)}
                placeholder="email / name..."
              />
            )}
          </FormField>
          <FormField label={t('roles.activeRoleLabel')}>
            {(props) => (
              <Select
                {...props}
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                options={[
                  { value: '', label: t('admin.users.filterAllRoles') },
                  ...ROLE_VALUES.map((r) => ({ value: r, label: t(`roles.${r}`) })),
                ]}
              />
            )}
          </FormField>
        </div>
      </Card>

      <Card>
        <AsyncStateView
          isLoading={usersQuery.isLoading}
          error={usersQuery.error}
          onRetry={() => void usersQuery.refetch()}
        >
          <Table
            rowKey={(r) => r.id}
            rows={usersQuery.data?.items ?? []}
            columns={[
              {
                key: 'user',
                header: 'User',
                render: (r) => (
                  <div>
                    <div className="font-bold text-ink">{r.email}</div>
                    {r.displayName ? (
                      <div className="text-[11px] text-muted">{r.displayName}</div>
                    ) : null}
                  </div>
                ),
              },
              {
                key: 'roles',
                header: 'Roles',
                render: (r) => (
                  <div className="flex flex-wrap gap-1">
                    {r.roles.map((rl) => (
                      <Badge key={rl} tone="teal">
                        {rl}
                      </Badge>
                    ))}
                    {r.adminGroups.map((grp) => (
                      <Badge key={grp} tone="blue">
                        {grp}
                      </Badge>
                    ))}
                  </div>
                ),
              },
              {
                key: 'kyc',
                header: 'KYC',
                render: (r) => <StatusBadge status={r.kycStatus} />,
              },
              {
                key: 'status',
                header: t('common.status'),
                render: (r) => <StatusBadge status={r.status} />,
              },
              {
                key: 'actions',
                header: t('common.actions'),
                align: 'right',
                render: (r) => (
                  <div className="flex flex-wrap justify-end gap-1.5">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setRoleTarget(r);
                        setSelectedRoles(r.roles as Role[]);
                        setSelectedGroups(r.adminGroups as AdminGroup[]);
                      }}
                    >
                      Roles
                    </Button>
                    <Button
                      size="sm"
                      variant={r.status === 'DISABLED' ? 'primary' : 'danger'}
                      onClick={() => {
                        setStatusTarget(r);
                        setLockReason('');
                      }}
                    >
                      {r.status === 'DISABLED'
                        ? t('admin.users.unlockAction')
                        : t('admin.users.lockAction')}
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setHistoryUserId(r.id)}>
                      {t('admin.users.loginHistoryAction')}
                    </Button>
                  </div>
                ),
              },
            ]}
          />
        </AsyncStateView>
      </Card>
    </div>
  );

  const kycPanel = (
    <Card>
      <AsyncStateView
        isLoading={kycQueueQuery.isLoading}
        error={kycQueueQuery.error}
        onRetry={() => void kycQueueQuery.refetch()}
      >
        {(kycQueueQuery.data ?? []).length === 0 ? (
          <EmptyState title={t('admin.users.kycQueueEmpty')} />
        ) : (
          <Table
            rowKey={(r) => r.id}
            rows={kycQueueQuery.data ?? []}
            columns={[
              {
                key: 'user',
                header: 'User',
                render: (r) => <span className="font-bold">{r.user.email}</span>,
              },
              {
                key: 'dup',
                header: 'Flags',
                render: (r) =>
                  r.duplicateFlag ? (
                    <Badge tone="red">DUPLICATE</Badge>
                  ) : (
                    <Badge tone="gray">OK</Badge>
                  ),
              },
              {
                key: 'docs',
                header: 'Docs',
                align: 'right',
                render: (r) => String(r.documents.length),
              },
              {
                key: 'at',
                header: 'Submitted',
                render: (r) => formatDateTime(r.createdAt, i18n.language),
              },
              {
                key: 'open',
                header: t('common.actions'),
                align: 'right',
                render: (r) => (
                  <Button
                    size="sm"
                    onClick={() => {
                      setSelectedKycId(r.id);
                      setZoomDocUrl(null);
                      setChecklist({
                        imageClear: false,
                        infoMatch: false,
                        faceMatch: false,
                        docValid: false,
                        bankNameMatch: false,
                      });
                    }}
                  >
                    {t('retailer.store.openActionDrawer')}
                  </Button>
                ),
              },
            ]}
          />
        )}
      </AsyncStateView>
    </Card>
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">{t('admin.users.title')}</h1>
        <p className="mt-1 text-xs text-muted">{t('admin.users.subtitle')}</p>
      </div>

      {pageError ? <Notice variant="danger">{pageError}</Notice> : null}

      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { key: 'users', label: t('admin.users.tabUsers'), content: usersPanel },
          { key: 'kyc', label: t('admin.users.tabKyc'), content: kycPanel },
        ]}
      />

      {/* Lock / Unlock Account Modal */}
      <Modal
        open={Boolean(statusTarget)}
        onClose={() => setStatusTarget(null)}
        title={
          statusTarget
            ? `${statusTarget.status === 'DISABLED' ? t('admin.users.unlockAction') : t('admin.users.lockAction')}: ${statusTarget.email}`
            : ''
        }
      >
        <div className="space-y-4">
          <FormField label={t('admin.users.lockReasonLabel')} required>
            {(props) => (
              <Textarea
                {...props}
                rows={3}
                value={lockReason}
                onChange={(e) => setLockReason(e.target.value)}
              />
            )}
          </FormField>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setStatusTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              disabled={lockReason.trim().length < 3 || updateStatusMutation.isPending}
              loading={updateStatusMutation.isPending}
              onClick={() => updateStatusMutation.mutate()}
            >
              {t('common.confirm')}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Grant / Change Roles Modal */}
      <Modal
        open={Boolean(roleTarget)}
        onClose={() => setRoleTarget(null)}
        title={roleTarget ? `Roles: ${roleTarget.email}` : ''}
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            {ROLE_VALUES.map((rl) => (
              <Checkbox
                key={rl}
                label={t(`roles.${rl}`)}
                checked={selectedRoles.includes(rl)}
                onChange={(checked) =>
                  setSelectedRoles((prev) =>
                    checked ? [...prev, rl] : prev.filter((x) => x !== rl),
                  )
                }
              />
            ))}
          </div>

          {selectedRoles.includes('admin' as Role) ? (
            <div className="space-y-2 border-t border-line pt-3">
              <div className="text-xs font-bold text-ink">Admin Groups</div>
              <div className="grid grid-cols-2 gap-2">
                {ADMIN_GROUPS.map((grp) => (
                  <Checkbox
                    key={grp}
                    label={grp}
                    checked={selectedGroups.includes(grp)}
                    onChange={(checked) =>
                      setSelectedGroups((prev) =>
                        checked ? [...prev, grp] : prev.filter((x) => x !== grp),
                      )
                    }
                  />
                ))}
              </div>
            </div>
          ) : null}

          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRoleTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              disabled={selectedRoles.length === 0 || updateRolesMutation.isPending}
              loading={updateRolesMutation.isPending}
              onClick={() => updateRolesMutation.mutate()}
            >
              {t('admin.users.updateRolesAction')}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Login History Modal */}
      <Modal
        open={Boolean(historyUserId)}
        onClose={() => setHistoryUserId('')}
        title={t('admin.users.loginHistoryAction')}
      >
        <div className="space-y-2 text-xs">
          {(loginHistoryQuery.data?.sessions ?? []).map((s) => (
            <div key={s.id} className="rounded border border-line p-2.5">
              <div className="flex justify-between font-mono font-bold">
                <span>{s.ip ?? '—'}</span>
                <span>{s.activeRole}</span>
              </div>
              <div className="mt-1 truncate text-[11px] text-muted">{s.userAgent ?? '—'}</div>
              <div className="mt-1 text-[11px] text-muted">
                {formatDateTime(s.lastUsedAt, i18n.language)}
              </div>
            </div>
          ))}
        </div>
      </Modal>

      {/* KYC Eye-Match Drawer */}
      <Drawer
        open={Boolean(selectedKycId)}
        onClose={() => setSelectedKycId('')}
        title={kycDetail ? `KYC — ${kycDetail.user.email}` : 'KYC'}
      >
        {kycDetail ? (
          <div className="space-y-4 text-xs">
            {kycDetail.duplicateFlag ? (
              <Notice variant="danger">{t('admin.users.kycDuplicateAlert')}</Notice>
            ) : null}

            <p className="text-[11px] text-muted">{t('admin.users.docAccessLoggedHint')}</p>

            <div className="rounded-md border border-line bg-surface-alt/50 p-3 space-y-1">
              <div className="font-bold text-ink">
                {kycDetail.user.profile?.displayName ?? kycDetail.user.email}
              </div>
              <div className="font-mono">CCCD: {kycDetail.cccdNumber ?? '—'}</div>
              {(kycDetail.user.bankAccounts ?? []).map((b) => (
                <div key={b.id} className="text-muted">
                  Bank: {b.bankName} · {b.holderName} (****{b.accountNoLast4})
                </div>
              ))}
            </div>

            <div className="space-y-2">
              {kycDetail.documents.map((doc) => (
                <div
                  key={doc.id}
                  className="flex items-center justify-between rounded border border-line p-2"
                >
                  <span className="font-mono font-semibold">{doc.type}</span>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void handleViewDocument(doc.id)}
                  >
                    {t('admin.users.viewDocAction')}
                  </Button>
                </div>
              ))}
            </div>

            {zoomDocUrl ? (
              <div className="rounded border border-line p-2">
                <img
                  src={zoomDocUrl}
                  alt="KYC Document Zoom"
                  className="max-h-60 w-full object-contain"
                />
              </div>
            ) : null}

            <div className="space-y-2 rounded-md border border-line p-3">
              <Checkbox
                label={t('admin.users.checkImageClear')}
                checked={checklist.imageClear}
                onChange={(e) => setChecklist((c) => ({ ...c, imageClear: e.target.checked }))}
              />
              <Checkbox
                label={t('admin.users.checkInfoMatch')}
                checked={checklist.infoMatch}
                onChange={(e) => setChecklist((c) => ({ ...c, infoMatch: e.target.checked }))}
              />
              <Checkbox
                label={t('admin.users.checkFaceMatch')}
                checked={checklist.faceMatch}
                onChange={(e) => setChecklist((c) => ({ ...c, faceMatch: e.target.checked }))}
              />
              <Checkbox
                label={t('admin.users.checkDocValid')}
                checked={checklist.docValid}
                onChange={(e) => setChecklist((c) => ({ ...c, docValid: e.target.checked }))}
              />
              <Checkbox
                label={t('admin.users.checkBankMatch')}
                checked={checklist.bankNameMatch}
                onChange={(e) => setChecklist((c) => ({ ...c, bankNameMatch: e.target.checked }))}
              />
            </div>

            <Button
              fullWidth
              disabled={!allChecked || approveKycMutation.isPending}
              loading={approveKycMutation.isPending}
              onClick={() => approveKycMutation.mutate()}
            >
              {t('admin.users.approveKycAction')}
            </Button>

            <div className="space-y-2 border-t border-line pt-3">
              <FormField label={t('admin.users.lockReasonLabel')}>
                {(props) => (
                  <Textarea
                    {...props}
                    rows={2}
                    value={kycReason}
                    onChange={(e) => setKycReason(e.target.value)}
                  />
                )}
              </FormField>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={kycReason.trim().length < 5 || needMoreKycMutation.isPending}
                  loading={needMoreKycMutation.isPending}
                  onClick={() => needMoreKycMutation.mutate()}
                >
                  {t('admin.users.needMoreKycAction')}
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  disabled={kycReason.trim().length < 5 || rejectKycMutation.isPending}
                  loading={rejectKycMutation.isPending}
                  onClick={() => rejectKycMutation.mutate()}
                >
                  {t('admin.users.rejectKycAction')}
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}
