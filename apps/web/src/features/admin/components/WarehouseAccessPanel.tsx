import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { AsyncStateView, Card, CardHeader, Checkbox } from '@/components/ui';
import type { WarehouseRights } from '@/features/staff/sourcing-warehouse-api';
import { ApiClientError, apiRequest } from '@/lib/api-client';

const path = '/api/v1/admin/sourcing-teams/warehouse-access';
type Member = { id: string; name: string; rights: WarehouseRights };
export function WarehouseAccessPanel() {
  const { t } = useTranslation();
  const cache = useQueryClient();
  const query = useQuery({
    queryKey: [path],
    retry: false,
    queryFn: ({ signal }) => apiRequest<Member[]>(path, { signal }),
  });
  const save = useMutation({
    mutationFn: ({ id, rights }: Member) =>
      apiRequest(path + '/' + encodeURIComponent(id), { method: 'PUT', body: rights }),
    onSuccess: () => cache.invalidateQueries({ queryKey: [path] }),
  });
  if (query.error instanceof ApiClientError && query.error.status === 403) return null;
  return (
    <Card>
      <CardHeader title={t('supplierDirectory.accessTitle')} />
      {save.isError && <p role="alert">{t('supplierDirectory.saveFailed')}</p>}
      <AsyncStateView
        isLoading={query.isLoading}
        error={query.error}
        isEmpty={query.data?.length === 0}
        emptyTitle={t('supplierDirectory.noStaff')}
        onRetry={() => void query.refetch()}
      >
        <div className="max-h-80 divide-y overflow-auto">
          {query.data?.map((m) => (
            <fieldset
              key={m.id}
              disabled={save.isPending}
              className="flex min-w-0 flex-wrap gap-4 py-3"
            >
              <legend className="break-all font-medium">{m.name}</legend>
              {(['contacts', 'costs', 'exportExcel'] as const).map((k) => (
                <Checkbox
                  key={k}
                  checked={m.rights[k]}
                  onChange={(e) =>
                    save.mutate({ ...m, rights: { ...m.rights, [k]: e.target.checked } })
                  }
                  label={t(
                    k === 'contacts'
                      ? 'supplierDirectory.contactsRight'
                      : k === 'costs'
                        ? 'supplierDirectory.costsRight'
                        : 'supplierDirectory.excelRight',
                  )}
                />
              ))}
            </fieldset>
          ))}
        </div>
      </AsyncStateView>
    </Card>
  );
}
