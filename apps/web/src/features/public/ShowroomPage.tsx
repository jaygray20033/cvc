import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';

import { Icon } from '@/components/icons/Icon';
import { SeoHead } from '@/components/seo/SeoHead';
import {
  AsyncStateView,
  Badge,
  Button,
  Card,
  DatePicker,
  FormField,
  Input,
  Notice,
  Textarea,
} from '@/components/ui';
import { useAuth } from '@/features/auth/AuthContext';
import { ApiClientError } from '@/lib/api-client';
import { cn } from '@/lib/cn';

import { publicApi, type PublicShowroomSlot, type PublicShowroomVisitResponse } from './api';

function getDefaultDateString(): string {
  const tomorrow = new Date(Date.now() + 86_400_000 + 7 * 3600_000);
  const y = tomorrow.getUTCFullYear();
  const m = String(tomorrow.getUTCMonth() + 1).padStart(2, '0');
  const d = String(tomorrow.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatSlotRange(slot: PublicShowroomSlot): string {
  const fmt = (iso: string) => {
    const shifted = new Date(new Date(iso).getTime() + 7 * 3600_000);
    const hh = String(shifted.getUTCHours()).padStart(2, '0');
    const mm = String(shifted.getUTCMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  };
  return `${fmt(slot.start)} – ${fmt(slot.end)}`;
}

const showroomBookingSchema = z.object({
  contactName: z.string().trim().min(2).max(191),
  contactPhone: z
    .string()
    .trim()
    .regex(/^[+0-9]{8,16}$/),
  contactEmail: z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)),
  partySize: z.coerce.number().int().min(1).max(50),
  purpose: z.string().trim().min(3).max(500),
  note: z.string().trim().max(500).optional(),
  website: z.string().optional(),
});

type ShowroomBookingValues = z.infer<typeof showroomBookingSchema>;

export default function ShowroomPage() {
  const { t } = useTranslation();
  const { isAuthenticated, me } = useAuth();

  const [selectedDate, setSelectedDate] = useState<string>(getDefaultDateString);
  const [selectedSlotStart, setSelectedSlotStart] = useState<string | null>(null);
  const [bookedVisit, setBookedVisit] = useState<PublicShowroomVisitResponse | null>(null);
  const [serverError, setServerError] = useState<ApiClientError | null>(null);

  const slotsQuery = useQuery({
    queryKey: ['public', 'showroom-slots', selectedDate],
    queryFn: ({ signal }) => publicApi.listShowroomSlots({ date: selectedDate }, signal),
  });

  const form = useForm<ShowroomBookingValues>({
    resolver: zodResolver(showroomBookingSchema),
    defaultValues: {
      contactName: '',
      contactPhone: '',
      contactEmail: me?.email ?? '',
      partySize: 1,
      purpose: '',
      note: '',
      website: '',
    },
  });

  const watchedPartySize = Number(form.watch('partySize') || 1);

  const selectedSlot = useMemo(
    () => slotsQuery.data?.slots.find((s) => s.start === selectedSlotStart) ?? null,
    [selectedSlotStart, slotsQuery.data?.slots],
  );

  const onSubmit = form.handleSubmit(async (values) => {
    setServerError(null);
    if (!selectedSlot || !selectedSlot.available || selectedSlot.remaining < values.partySize) {
      setServerError(
        new ApiClientError({
          status: 400,
          code: 'SLOT_REQUIRED',
          message: t('publicPages.showroom.selectSlotPrompt'),
        }),
      );
      return;
    }

    try {
      const res = isAuthenticated
        ? await publicApi.bookAuthShowroomVisit({
            scheduledAt: selectedSlot.start,
            partySize: values.partySize,
            purpose: values.purpose,
            note: values.note?.trim() ? values.note.trim() : undefined,
          })
        : await publicApi.bookPublicShowroomVisit({
            contactName: values.contactName,
            contactPhone: values.contactPhone,
            contactEmail: values.contactEmail?.trim() ? values.contactEmail.trim() : undefined,
            scheduledAt: selectedSlot.start,
            partySize: values.partySize,
            purpose: values.purpose,
            note: values.note?.trim() ? values.note.trim() : undefined,
            website: values.website ?? '',
          });

      setBookedVisit(res);
      setSelectedSlotStart(null);
      void slotsQuery.refetch();
    } catch (err) {
      setServerError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError({
              status: 500,
              code: 'SHOWROOM_BOOKING_ERROR',
              message: t('errors.unexpectedError'),
            }),
      );
    }
  });

  return (
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-8 sm:px-6">
      <SeoHead
        title={t('publicPages.showroom.seoTitle')}
        description={t('publicPages.showroom.seoDesc')}
        canonicalPath="/showroom"
      />

      <div className="max-w-3xl">
        <div className="text-[11px] font-bold tracking-widest uppercase text-teal">
          {t('publicPages.showroom.eyebrow')}
        </div>
        <h1 className="mt-1 text-2xl font-extrabold text-ink sm:text-3xl">
          {t('publicPages.showroom.title')}
        </h1>
        <p className="mt-1.5 text-xs leading-relaxed text-muted">
          {t('publicPages.showroom.subtitle')}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {[
          {
            icon: 'box' as const,
            title: t('publicPages.showroom.feature1Title'),
            desc: t('publicPages.showroom.feature1Desc'),
          },
          {
            icon: 'store' as const,
            title: t('publicPages.showroom.feature2Title'),
            desc: t('publicPages.showroom.feature2Desc'),
          },
          {
            icon: 'calendar' as const,
            title: t('publicPages.showroom.feature3Title'),
            desc: t('publicPages.showroom.feature3Desc'),
          },
        ].map((f) => (
          <Card key={f.title} className="space-y-2">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-md bg-mint text-teal">
              <Icon name={f.icon} size={18} />
            </span>
            <h2 className="text-sm font-bold text-ink">{f.title}</h2>
            <p className="text-xs leading-relaxed text-muted">{f.desc}</p>
          </Card>
        ))}
      </div>

      {bookedVisit ? (
        <Card>
          <Notice variant="info" title={t('publicPages.showroom.bookingSuccessTitle')}>
            <p className="mb-3">
              {t('publicPages.showroom.bookingSuccessBody', {
                scheduledAt: new Date(bookedVisit.scheduledAt).toLocaleString('vi-VN'),
                partySize: bookedVisit.partySize,
                status: bookedVisit.status,
              })}
            </p>
            <Button size="sm" variant="secondary" onClick={() => setBookedVisit(null)}>
              {t('publicPages.showroom.bookAnother')}
            </Button>
          </Notice>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <Card className="space-y-4 lg:col-span-7">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-base font-extrabold text-ink">
                  {t('publicPages.showroom.slotsHeading')}
                </h2>
                {slotsQuery.data ? (
                  <p className="mt-0.5 text-[11px] text-muted">
                    {t('publicPages.showroom.hoursInfo', {
                      open: slotsQuery.data.openHour,
                      close: slotsQuery.data.closeHour,
                      minutes: slotsQuery.data.slotMinutes,
                    })}
                  </p>
                ) : null}
              </div>

              <div className="w-44">
                <FormField label={t('publicPages.showroom.dateLabel')}>
                  {(props) => (
                    <DatePicker
                      {...props}
                      value={selectedDate}
                      onChange={(e) => {
                        setSelectedDate(e.target.value);
                        setSelectedSlotStart(null);
                      }}
                    />
                  )}
                </FormField>
              </div>
            </div>

            <AsyncStateView
              isLoading={slotsQuery.isLoading}
              error={slotsQuery.error}
              isEmpty={(slotsQuery.data?.slots.length ?? 0) === 0}
              emptyTitle={t('publicPages.showroom.noSlotsTitle')}
              onRetry={() => void slotsQuery.refetch()}
            >
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {(slotsQuery.data?.slots ?? []).map((slot) => {
                  const canFit = slot.available && slot.remaining >= Math.max(1, watchedPartySize);
                  const isSelected = selectedSlotStart === slot.start;
                  return (
                    <button
                      key={slot.start}
                      type="button"
                      disabled={!canFit}
                      aria-pressed={isSelected}
                      onClick={() => setSelectedSlotStart(slot.start)}
                      className={cn(
                        'flex items-center justify-between rounded-md border p-3 text-left text-xs transition',
                        isSelected
                          ? 'border-teal bg-mint font-bold text-teal'
                          : canFit
                            ? 'border-line bg-surface hover:border-teal'
                            : 'cursor-not-allowed border-line bg-surface-alt/60 text-muted opacity-60',
                      )}
                    >
                      <span className="font-mono font-semibold">{formatSlotRange(slot)}</span>
                      <Badge tone={!canFit ? 'gray' : isSelected ? 'teal' : 'blue'}>
                        {!canFit
                          ? t('publicPages.showroom.slotFull')
                          : isSelected
                            ? t('publicPages.showroom.slotSelected')
                            : t('publicPages.showroom.slotRemaining', {
                                remaining: slot.remaining,
                                capacity: slot.capacity,
                              })}
                      </Badge>
                    </button>
                  );
                })}
              </div>
            </AsyncStateView>
          </Card>

          <Card className="space-y-4 lg:col-span-5">
            <h2 className="text-base font-extrabold text-ink">
              {t('publicPages.showroom.bookingHeading')}
            </h2>

            {selectedSlot ? (
              <Notice variant="info">
                {t('publicPages.showroom.selectedSlotBanner', {
                  timeRange: formatSlotRange(selectedSlot),
                  date: selectedDate,
                })}
              </Notice>
            ) : (
              <Notice variant="warning">{t('publicPages.showroom.selectSlotPrompt')}</Notice>
            )}

            {serverError ? <Notice variant="danger">{serverError.message}</Notice> : null}

            <form onSubmit={(e) => void onSubmit(e)} className="space-y-3.5" noValidate>
              <FormField
                label={t('publicPages.showroom.contactNameLabel')}
                required
                error={form.formState.errors.contactName ? t('common.required') : undefined}
              >
                {(props) => (
                  <Input
                    {...props}
                    {...form.register('contactName')}
                    placeholder={t('publicPages.showroom.contactNamePlaceholder')}
                  />
                )}
              </FormField>

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <FormField
                  label={t('publicPages.showroom.contactPhoneLabel')}
                  required
                  error={form.formState.errors.contactPhone ? t('common.required') : undefined}
                >
                  {(props) => (
                    <Input
                      {...props}
                      {...form.register('contactPhone')}
                      type="tel"
                      placeholder={t('publicPages.showroom.contactPhonePlaceholder')}
                    />
                  )}
                </FormField>

                <FormField
                  label={t('publicPages.showroom.partySizeLabel')}
                  required
                  error={form.formState.errors.partySize ? t('common.required') : undefined}
                >
                  {(props) => (
                    <Input
                      {...props}
                      {...form.register('partySize')}
                      type="number"
                      min={1}
                      max={50}
                    />
                  )}
                </FormField>
              </div>

              <FormField
                label={t('publicPages.showroom.contactEmailLabel')}
                error={form.formState.errors.contactEmail ? t('common.required') : undefined}
              >
                {(props) => (
                  <Input
                    {...props}
                    {...form.register('contactEmail')}
                    type="email"
                    placeholder={t('publicPages.showroom.contactEmailPlaceholder')}
                  />
                )}
              </FormField>

              <FormField
                label={t('publicPages.showroom.purposeLabel')}
                required
                error={form.formState.errors.purpose ? t('common.required') : undefined}
              >
                {(props) => (
                  <Textarea
                    {...props}
                    {...form.register('purpose')}
                    rows={3}
                    placeholder={t('publicPages.showroom.purposePlaceholder')}
                  />
                )}
              </FormField>

              <FormField label={t('publicPages.showroom.noteLabel')}>
                {(props) => (
                  <Input
                    {...props}
                    {...form.register('note')}
                    placeholder={t('publicPages.showroom.notePlaceholder')}
                  />
                )}
              </FormField>

              {/* Anti-spam honeypot */}
              <div aria-hidden="true" className="sr-only">
                <label htmlFor="showroom-company-website">
                  {t('publicPages.contact.honeypotLabel')}
                </label>
                <input
                  id="showroom-company-website"
                  type="text"
                  tabIndex={-1}
                  autoComplete="off"
                  {...form.register('website')}
                />
              </div>

              <Button
                type="submit"
                fullWidth
                disabled={!selectedSlot}
                loading={form.formState.isSubmitting}
                iconRight="arrow"
              >
                {t('publicPages.showroom.submitBooking')}
              </Button>
            </form>
          </Card>
        </div>
      )}
    </div>
  );
}
