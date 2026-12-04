import { Currency } from '@cvc/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';

import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  FormField,
  Input,
  NumberInput,
  StatusBadge,
  Table,
  useToast,
} from '@/components/ui';
import { formatDateTime, formatMoney } from '@/lib/format';

import { usePosOutbox } from './hooks';

const posSchema = z.object({
  storeId: z.string().trim().min(1),
  sku: z.string().trim().min(1).max(32),
  quantity: z.coerce.number().int().min(1).max(100_000),
  note: z.string().trim().max(500).optional(),
});
type PosFormValues = z.infer<typeof posSchema>;

export default function PosTerminalPage() {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const { isOnline, items, syncing, syncNow, recordOrQueueSale } = usePosOutbox();
  const [unitPriceRaw, setUnitPriceRaw] = useState('150000');

  const form = useForm<PosFormValues>({
    resolver: zodResolver(posSchema),
    defaultValues: {
      storeId: '',
      sku: '',
      quantity: 1,
      note: '',
    },
  });

  const onSubmit = form.handleSubmit(async (values) => {
    const parsedPrice = Number(unitPriceRaw || '0');
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) return;

    const result = await recordOrQueueSale({
      storeId: values.storeId,
      note: values.note?.trim() || undefined,
      lines: [
        {
          sku: values.sku,
          quantity: values.quantity,
          unitPrice: parsedPrice,
        },
      ],
    });

    if (result.deduplicated) {
      pushToast(t('pos.duplicateBlocked'));
      return;
    }

    form.reset({
      storeId: values.storeId,
      sku: '',
      quantity: 1,
      note: '',
    });

    if (result.syncedNow) {
      pushToast(t('pos.syncedSuccess', { count: 1 }));
    } else {
      pushToast(t('pos.queuedOffline'));
    }
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold">{t('pos.title')}</h1>
          <p className="mt-1 text-xs text-muted">{t('pos.subtitle')}</p>
        </div>
        <Badge tone={isOnline ? 'teal' : 'orange'}>
          {isOnline ? t('common.online') : t('common.offline')}
        </Badge>
      </div>

      <Card>
        <CardHeader title={t('pos.recordSale')} />
        <form
          onSubmit={(e) => void onSubmit(e)}
          className="grid grid-cols-1 gap-4 md:grid-cols-2"
          noValidate
        >
          <FormField
            label={t('pos.storeIdLabel')}
            required
            error={form.formState.errors.storeId ? t('common.required') : undefined}
          >
            {(props) => <Input {...props} {...form.register('storeId')} />}
          </FormField>

          <FormField
            label={t('pos.skuLabel')}
            required
            error={form.formState.errors.sku ? t('common.required') : undefined}
          >
            {(props) => <Input {...props} {...form.register('sku')} icon="scan" />}
          </FormField>

          <FormField
            label={t('pos.quantityLabel')}
            required
            error={form.formState.errors.quantity ? t('common.required') : undefined}
          >
            {(props) => (
              <Input
                {...props}
                {...form.register('quantity')}
                type="number"
                min={1}
                inputMode="numeric"
              />
            )}
          </FormField>

          <FormField label={t('pos.unitPriceLabel')} required>
            {(props) => (
              <NumberInput
                {...props}
                currency={Currency.VND}
                value={unitPriceRaw}
                onChange={setUnitPriceRaw}
              />
            )}
          </FormField>

          <FormField label={t('pos.noteLabel')} fullWidth>
            {(props) => <Input {...props} {...form.register('note')} />}
          </FormField>

          <div className="col-span-full flex flex-wrap gap-2.5">
            <Button type="submit" icon="scan" loading={form.formState.isSubmitting}>
              {t('pos.recordSale')}
            </Button>
            {items.length > 0 ? (
              <Button
                type="button"
                variant="secondary"
                icon="refresh"
                loading={syncing}
                onClick={() => void syncNow()}
              >
                {syncing ? t('pos.syncing') : t('pos.syncNow')}
              </Button>
            ) : null}
          </div>
        </form>
      </Card>

      <Card>
        <CardHeader title={t('pos.outboxTitle')} />
        {items.length === 0 ? (
          <EmptyState title={t('pos.outboxEmpty')} icon="check" />
        ) : (
          <Table
            rowKey={(r) => r.key}
            rows={items}
            columns={[
              {
                key: 'ref',
                header: 'Ref',
                render: (r) => <span className="font-mono">{r.externalId}</span>,
              },
              {
                key: 'sku',
                header: 'SKU',
                render: (r) =>
                  r.lines.map((l) => `${l.sku ?? l.productId} × ${l.quantity}`).join(', '),
              },
              {
                key: 'total',
                header: 'Total',
                align: 'right',
                render: (r) => {
                  const total = r.lines.reduce((sum, l) => sum + l.quantity * l.unitPrice, 0);
                  return formatMoney(total, Currency.VND, i18n.language);
                },
              },
              {
                key: 'soldAt',
                header: 'Time',
                render: (r) => formatDateTime(r.soldAt, i18n.language),
              },
              {
                key: 'status',
                header: t('common.status'),
                render: (r) => <StatusBadge status={r.status} />,
              },
            ]}
          />
        )}
      </Card>
    </div>
  );
}
