import { slugifySegment } from '@cvc/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { z } from 'zod';

import { buildFaqJsonLd, SeoHead } from '@/components/seo/SeoHead';
import {
  Button,
  Card,
  EmptyState,
  FormField,
  Input,
  Notice,
  Select,
  Tabs,
  Textarea,
} from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';

import { publicApi, type PublicContactResponse } from './api';

const contactFormSchema = z.object({
  name: z.string().trim().min(2).max(191),
  email: z.string().trim().email().max(191),
  phone: z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || /^[+0-9 ()-]{8,20}$/.test(v)),
  category: z.enum(['ORDER', 'PAYMENT', 'ACCOUNT', 'SHIPPING', 'OTHER']),
  subject: z.string().trim().min(3).max(200),
  message: z.string().trim().min(10).max(5000),
  website: z.string().optional(),
});

type ContactFormValues = z.infer<typeof contactFormSchema>;

function normalizeSearchText(text: string): string {
  return slugifySegment(text).replace(/-/g, ' ');
}

export default function ContactAndHelpPage() {
  const { t } = useTranslation();
  const [ticketResult, setTicketResult] = useState<PublicContactResponse | null>(null);
  const [serverError, setServerError] = useState<ApiClientError | null>(null);
  const [faqQuery, setFaqQuery] = useState('');
  const [roleTab, setRoleTab] = useState<'buyer' | 'participant' | 'retailer' | 'supplier'>(
    'buyer',
  );
  const [expandedStep, setExpandedStep] = useState<string>('buyer-0');

  const form = useForm<ContactFormValues>({
    resolver: zodResolver(contactFormSchema),
    defaultValues: {
      name: '',
      email: '',
      phone: '',
      category: 'OTHER',
      subject: '',
      message: '',
      website: '',
    },
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setServerError(null);
    // Client-side defense-in-depth alongside server honeypot check (`400 SPAM_DETECTED`).
    if (values.website && values.website.trim().length > 0) {
      setServerError(
        new ApiClientError({
          status: 400,
          code: 'SPAM_DETECTED',
          message: t('errors.unexpectedError'),
        }),
      );
      return;
    }

    try {
      const res = await publicApi.submitContact({
        name: values.name,
        email: values.email,
        phone: values.phone?.trim() ? values.phone.trim() : undefined,
        category: values.category,
        subject: values.subject,
        message: values.message,
        website: values.website ?? '',
      });
      setTicketResult(res);
      form.reset();
    } catch (err) {
      setServerError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError({
              status: 500,
              code: 'CONTACT_ERROR',
              message: t('errors.unexpectedError'),
            }),
      );
    }
  });

  const allFaqItems = useMemo(
    () => [
      {
        question: t('publicPages.contact.faqItems.q1'),
        answer: t('publicPages.contact.faqItems.a1'),
      },
      {
        question: t('publicPages.contact.faqItems.q2'),
        answer: t('publicPages.contact.faqItems.a2'),
      },
      {
        question: t('publicPages.contact.faqItems.q3'),
        answer: t('publicPages.contact.faqItems.a3'),
      },
      {
        question: t('publicPages.contact.faqItems.q4'),
        answer: t('publicPages.contact.faqItems.a4'),
      },
      {
        question: t('publicPages.contact.faqItems.q5'),
        answer: t('publicPages.contact.faqItems.a5'),
      },
      {
        question: t('publicPages.contact.faqItems.q6'),
        answer: t('publicPages.contact.faqItems.a6'),
      },
    ],
    [t],
  );

  const filteredFaq = useMemo(() => {
    const q = normalizeSearchText(faqQuery);
    if (!q) return allFaqItems;
    return allFaqItems.filter((item) => {
      const haystack = normalizeSearchText(`${item.question} ${item.answer}`);
      return haystack.includes(q);
    });
  }, [allFaqItems, faqQuery]);

  const faqJsonLd = useMemo(() => buildFaqJsonLd(allFaqItems), [allFaqItems]);

  const roleGuides = useMemo(
    () => [
      {
        key: 'buyer' as const,
        tab: t('publicPages.contact.roleHelp.buyer.tab'),
        summary: t('publicPages.contact.roleHelp.buyer.summary'),
        ctaLabel: t('publicPages.contact.roleHelp.buyer.ctaLabel'),
        ctaTo: '/market',
        steps: [
          {
            title: t('publicPages.contact.roleHelp.buyer.s1Title'),
            body: t('publicPages.contact.roleHelp.buyer.s1Body'),
          },
          {
            title: t('publicPages.contact.roleHelp.buyer.s2Title'),
            body: t('publicPages.contact.roleHelp.buyer.s2Body'),
          },
          {
            title: t('publicPages.contact.roleHelp.buyer.s3Title'),
            body: t('publicPages.contact.roleHelp.buyer.s3Body'),
          },
          {
            title: t('publicPages.contact.roleHelp.buyer.s4Title'),
            body: t('publicPages.contact.roleHelp.buyer.s4Body'),
          },
        ],
      },
      {
        key: 'participant' as const,
        tab: t('publicPages.contact.roleHelp.participant.tab'),
        summary: t('publicPages.contact.roleHelp.participant.summary'),
        ctaLabel: t('publicPages.contact.roleHelp.participant.ctaLabel'),
        ctaTo: '/legal/purchasing-risk',
        steps: [
          {
            title: t('publicPages.contact.roleHelp.participant.s1Title'),
            body: t('publicPages.contact.roleHelp.participant.s1Body'),
          },
          {
            title: t('publicPages.contact.roleHelp.participant.s2Title'),
            body: t('publicPages.contact.roleHelp.participant.s2Body'),
          },
          {
            title: t('publicPages.contact.roleHelp.participant.s3Title'),
            body: t('publicPages.contact.roleHelp.participant.s3Body'),
          },
          {
            title: t('publicPages.contact.roleHelp.participant.s4Title'),
            body: t('publicPages.contact.roleHelp.participant.s4Body'),
          },
        ],
      },
      {
        key: 'retailer' as const,
        tab: t('publicPages.contact.roleHelp.retailer.tab'),
        summary: t('publicPages.contact.roleHelp.retailer.summary'),
        ctaLabel: t('publicPages.contact.roleHelp.retailer.ctaLabel'),
        ctaTo: '/services',
        steps: [
          {
            title: t('publicPages.contact.roleHelp.retailer.s1Title'),
            body: t('publicPages.contact.roleHelp.retailer.s1Body'),
          },
          {
            title: t('publicPages.contact.roleHelp.retailer.s2Title'),
            body: t('publicPages.contact.roleHelp.retailer.s2Body'),
          },
          {
            title: t('publicPages.contact.roleHelp.retailer.s3Title'),
            body: t('publicPages.contact.roleHelp.retailer.s3Body'),
          },
          {
            title: t('publicPages.contact.roleHelp.retailer.s4Title'),
            body: t('publicPages.contact.roleHelp.retailer.s4Body'),
          },
        ],
      },
      {
        key: 'supplier' as const,
        tab: t('publicPages.contact.roleHelp.supplier.tab'),
        summary: t('publicPages.contact.roleHelp.supplier.summary'),
        ctaLabel: t('publicPages.contact.roleHelp.supplier.ctaLabel'),
        ctaTo: '/market?tab=stores',
        steps: [
          {
            title: t('publicPages.contact.roleHelp.supplier.s1Title'),
            body: t('publicPages.contact.roleHelp.supplier.s1Body'),
          },
          {
            title: t('publicPages.contact.roleHelp.supplier.s2Title'),
            body: t('publicPages.contact.roleHelp.supplier.s2Body'),
          },
          {
            title: t('publicPages.contact.roleHelp.supplier.s3Title'),
            body: t('publicPages.contact.roleHelp.supplier.s3Body'),
          },
          {
            title: t('publicPages.contact.roleHelp.supplier.s4Title'),
            body: t('publicPages.contact.roleHelp.supplier.s4Body'),
          },
        ],
      },
    ],
    [t],
  );

  return (
    <div className="mx-auto max-w-6xl space-y-10 px-4 py-8 sm:px-6">
      <SeoHead
        title={t('publicPages.contact.seoTitle')}
        description={t('publicPages.contact.seoDesc')}
        canonicalPath="/contact"
        jsonLd={faqJsonLd}
      />

      <div className="max-w-3xl">
        <div className="text-[11px] font-bold tracking-widest uppercase text-teal">
          {t('publicPages.contact.eyebrow')}
        </div>
        <h1 className="mt-1 text-2xl font-extrabold text-ink sm:text-3xl">
          {t('publicPages.contact.title')}
        </h1>
        <p className="mt-1.5 text-xs leading-relaxed text-muted">
          {t('publicPages.contact.subtitle')}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-5">
          <Card className="space-y-4">
            <h2 className="text-base font-extrabold text-ink">
              {t('publicPages.contact.infoTitle')}
            </h2>
            <dl className="space-y-3 text-xs">
              <div>
                <dt className="font-semibold text-muted">{t('publicPages.contact.officeLabel')}</dt>
                <dd className="mt-0.5 text-ink">{t('publicPages.contact.officeValue')}</dd>
              </div>
              <div>
                <dt className="font-semibold text-muted">{t('publicPages.contact.emailLabel')}</dt>
                <dd className="mt-0.5 font-mono text-ink">{t('publicPages.contact.emailValue')}</dd>
              </div>
              <div>
                <dt className="font-semibold text-muted">{t('publicPages.contact.phoneLabel')}</dt>
                <dd className="mt-0.5 font-semibold text-ink">
                  {t('publicPages.contact.phoneValue')}
                </dd>
              </div>
            </dl>
          </Card>

          <Notice variant="warning">{t('publicPages.contact.securityReminder')}</Notice>
        </div>

        <div className="lg:col-span-7">
          <Card className="space-y-4">
            <h2 className="text-base font-extrabold text-ink">
              {t('publicPages.contact.formTitle')}
            </h2>

            {ticketResult ? (
              <Notice variant="info" title={t('publicPages.contact.successTitle')}>
                <p className="mb-3">
                  {t('publicPages.contact.successBody', { ticketNo: ticketResult.ticketNo })}
                </p>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setTicketResult(null);
                    setServerError(null);
                  }}
                >
                  {t('publicPages.contact.sendAnother')}
                </Button>
              </Notice>
            ) : (
              <form onSubmit={(e) => void onSubmit(e)} className="space-y-4" noValidate>
                {serverError ? <Notice variant="danger">{serverError.message}</Notice> : null}

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <FormField
                    label={t('publicPages.contact.nameLabel')}
                    required
                    error={form.formState.errors.name ? t('common.required') : undefined}
                  >
                    {(props) => (
                      <Input
                        {...props}
                        {...form.register('name')}
                        placeholder={t('publicPages.contact.namePlaceholder')}
                      />
                    )}
                  </FormField>

                  <FormField
                    label={t('publicPages.contact.emailInputLabel')}
                    required
                    error={form.formState.errors.email ? t('common.required') : undefined}
                  >
                    {(props) => (
                      <Input
                        {...props}
                        {...form.register('email')}
                        type="email"
                        placeholder={t('publicPages.contact.emailInputPlaceholder')}
                      />
                    )}
                  </FormField>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <FormField
                    label={t('publicPages.contact.phoneInputLabel')}
                    error={form.formState.errors.phone ? t('common.required') : undefined}
                  >
                    {(props) => (
                      <Input
                        {...props}
                        {...form.register('phone')}
                        type="tel"
                        placeholder={t('publicPages.contact.phoneInputPlaceholder')}
                      />
                    )}
                  </FormField>

                  <FormField label={t('publicPages.contact.categoryLabel')}>
                    {(props) => (
                      <Select
                        {...props}
                        {...form.register('category')}
                        options={[
                          { value: 'ORDER', label: t('publicPages.contact.catOrder') },
                          { value: 'PAYMENT', label: t('publicPages.contact.catPayment') },
                          { value: 'ACCOUNT', label: t('publicPages.contact.catAccount') },
                          { value: 'SHIPPING', label: t('publicPages.contact.catShipping') },
                          { value: 'OTHER', label: t('publicPages.contact.catOther') },
                        ]}
                      />
                    )}
                  </FormField>
                </div>

                <FormField
                  label={t('publicPages.contact.subjectLabel')}
                  required
                  error={form.formState.errors.subject ? t('common.required') : undefined}
                >
                  {(props) => (
                    <Input
                      {...props}
                      {...form.register('subject')}
                      placeholder={t('publicPages.contact.subjectPlaceholder')}
                    />
                  )}
                </FormField>

                <FormField
                  label={t('publicPages.contact.messageLabel')}
                  required
                  error={form.formState.errors.message ? t('common.required') : undefined}
                >
                  {(props) => (
                    <Textarea
                      {...props}
                      {...form.register('message')}
                      rows={4}
                      placeholder={t('publicPages.contact.messagePlaceholder')}
                    />
                  )}
                </FormField>

                {/* Anti-spam honeypot field — hidden from humans & screen readers */}
                <div aria-hidden="true" className="sr-only">
                  <label htmlFor="contact-company-website">
                    {t('publicPages.contact.honeypotLabel')}
                  </label>
                  <input
                    id="contact-company-website"
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    {...form.register('website')}
                  />
                </div>

                <Button type="submit" loading={form.formState.isSubmitting} iconRight="arrow">
                  {t('publicPages.contact.submitAction')}
                </Button>
              </form>
            )}
          </Card>
        </div>
      </div>

      {/* C7 Role-Based Interactive Help Center */}
      <section id="role-help-center" className="space-y-4">
        <div className="max-w-3xl">
          <div className="text-[11px] font-bold tracking-widest uppercase text-teal">
            {t('publicPages.contact.roleHelp.eyebrow')}
          </div>
          <h2 className="mt-1 text-xl font-extrabold text-ink">
            {t('publicPages.contact.roleHelp.heading')}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            {t('publicPages.contact.roleHelp.subtitle')}
          </p>
        </div>

        <Tabs
          value={roleTab}
          onChange={(next) => {
            const typed = next as 'buyer' | 'participant' | 'retailer' | 'supplier';
            setRoleTab(typed);
            setExpandedStep(`${typed}-0`);
          }}
          items={roleGuides.map((guide) => ({
            key: guide.key,
            label: guide.tab,
            content: (
              <Card className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
                  <div>
                    <p className="text-sm font-semibold text-ink">{guide.summary}</p>
                    <p className="mt-0.5 text-[11px] text-muted">
                      {t('publicPages.contact.roleHelp.expandHint')}
                    </p>
                  </div>
                  <Link
                    to={guide.ctaTo}
                    className="inline-flex items-center rounded-md border border-teal/40 bg-mint/30 px-3 py-1.5 text-xs font-bold text-teal hover:bg-mint/50"
                  >
                    {guide.ctaLabel}
                  </Link>
                </div>

                <div className="space-y-2">
                  {guide.steps.map((step, idx) => {
                    const stepId = `${guide.key}-${idx}`;
                    const isOpen = expandedStep === stepId;
                    const panelId = `role-guide-panel-${stepId}`;
                    return (
                      <div key={stepId} className="rounded-md border border-line bg-surface-alt/40">
                        <h3>
                          <button
                            type="button"
                            aria-expanded={isOpen}
                            aria-controls={panelId}
                            onClick={() => setExpandedStep(isOpen ? '' : stepId)}
                            className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-xs font-bold text-ink hover:bg-surface-alt"
                          >
                            <span>{step.title}</span>
                            <span aria-hidden="true" className="font-mono text-sm text-teal">
                              {isOpen ? '−' : '+'}
                            </span>
                          </button>
                        </h3>
                        {isOpen ? (
                          <div
                            id={panelId}
                            className="border-t border-line bg-surface px-4 py-3 text-xs leading-relaxed text-muted"
                          >
                            {step.body}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </Card>
            ),
          }))}
        />
      </section>

      {/* Searchable Help Center / FAQ */}
      <section id="faq" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h2 className="text-xl font-extrabold text-ink">{t('publicPages.contact.faqHeading')}</h2>
          <div className="w-full sm:w-80">
            <FormField label={t('publicPages.contact.faqSearchLabel')}>
              {(props) => (
                <Input
                  {...props}
                  type="search"
                  value={faqQuery}
                  onChange={(e) => setFaqQuery(e.target.value)}
                  placeholder={t('publicPages.contact.faqSearchPlaceholder')}
                />
              )}
            </FormField>
          </div>
        </div>

        {filteredFaq.length > 0 ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {filteredFaq.map((item) => (
              <Card key={item.question} className="space-y-2">
                <h3 className="text-sm font-bold text-ink">{item.question}</h3>
                <p className="text-xs leading-relaxed text-muted">{item.answer}</p>
              </Card>
            ))}
          </div>
        ) : (
          <EmptyState
            title={t('common.noResults')}
            description={t('publicPages.contact.faqEmpty')}
          />
        )}
      </section>
    </div>
  );
}
