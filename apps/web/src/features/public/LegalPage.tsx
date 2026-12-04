import {
  CURRENT_TERMS_EFFECTIVE_DATE,
  CURRENT_TERMS_VERSION,
  LEGAL_DOCUMENT_SLUGS,
  type LegalDocumentSlug,
} from '@cvc/shared';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { SeoHead } from '@/components/seo/SeoHead';
import { Badge, Breadcrumb, Button, Card, Notice, Tabs } from '@/components/ui';

type DocKeyMap = Record<
  LegalDocumentSlug,
  'terms' | 'privacy' | 'operations' | 'refundClaims' | 'purchasingRisk' | 'serviceTerms'
>;

const DOC_LOCALE_KEY: DocKeyMap = {
  terms: 'terms',
  privacy: 'privacy',
  operations: 'operations',
  'refund-claims': 'refundClaims',
  'purchasing-risk': 'purchasingRisk',
  'service-terms': 'serviceTerms',
};

function isValidLegalSlug(value: string | undefined): value is LegalDocumentSlug {
  return Boolean(value && (LEGAL_DOCUMENT_SLUGS as readonly string[]).includes(value));
}

export default function LegalPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { doc } = useParams<{ doc?: string }>();

  const activeSlug: LegalDocumentSlug = isValidLegalSlug(doc) ? doc : 'terms';
  const localeKey = DOC_LOCALE_KEY[activeSlug];
  const canonicalPath = doc && isValidLegalSlug(doc) ? `/legal/${doc}` : '/legal';

  const tabItems = LEGAL_DOCUMENT_SLUGS.map((slug) => {
    const k = DOC_LOCALE_KEY[slug];
    return {
      key: slug,
      label: t(`publicPages.legal.docs.${k}.tab`),
      content: (
        <Card className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
            <div>
              <h2 className="text-xl font-extrabold text-ink">
                {t(`publicPages.legal.docs.${k}.title`)}
              </h2>
              <p className="mt-1 text-xs text-muted">{t(`publicPages.legal.docs.${k}.summary`)}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="teal">
                {t('publicPages.legal.versionLabel')}: v{CURRENT_TERMS_VERSION}
              </Badge>
              <Badge tone="gray">
                {t('publicPages.legal.effectiveDateLabel')}: {CURRENT_TERMS_EFFECTIVE_DATE}
              </Badge>
            </div>
          </div>

          {slug === 'purchasing-risk' ? (
            <Notice variant="warning" title={t('publicPages.servicesGuide.riskNoticeTitle')}>
              {t('publicPages.servicesGuide.riskNoticeBody')}
            </Notice>
          ) : null}

          <div className="space-y-4 text-xs leading-relaxed text-ink">
            <section className="space-y-1.5">
              <h3 className="text-sm font-bold text-ink">
                {t(`publicPages.legal.docs.${k}.s1Title`)}
              </h3>
              <p className="text-muted">{t(`publicPages.legal.docs.${k}.s1Body`)}</p>
            </section>
            <section className="space-y-1.5">
              <h3 className="text-sm font-bold text-ink">
                {t(`publicPages.legal.docs.${k}.s2Title`)}
              </h3>
              <p className="text-muted">{t(`publicPages.legal.docs.${k}.s2Body`)}</p>
            </section>
            <section className="space-y-1.5">
              <h3 className="text-sm font-bold text-ink">
                {t(`publicPages.legal.docs.${k}.s3Title`)}
              </h3>
              <p className="text-muted">{t(`publicPages.legal.docs.${k}.s3Body`)}</p>
            </section>
          </div>
        </Card>
      ),
    };
  });

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
      <SeoHead
        title={`${t(`publicPages.legal.docs.${localeKey}.title`)} (v${CURRENT_TERMS_VERSION}) | CVC`}
        description={t(`publicPages.legal.docs.${localeKey}.summary`)}
        canonicalPath={canonicalPath}
      />

      <Breadcrumb
        items={[
          { label: t('nav.home'), to: '/' },
          { label: t('publicPages.nav.legal'), to: '/legal' },
          ...(doc && isValidLegalSlug(doc)
            ? [{ label: t(`publicPages.legal.docs.${localeKey}.tab`) }]
            : []),
        ]}
      />

      <div className="max-w-3xl">
        <div className="text-[11px] font-bold tracking-widest uppercase text-teal">
          {t('publicPages.legal.eyebrow')}
        </div>
        <h1 className="mt-1 text-2xl font-extrabold text-ink sm:text-3xl">
          {t('publicPages.legal.title')}
        </h1>
        <p className="mt-1.5 text-xs leading-relaxed text-muted">
          {t('publicPages.legal.subtitle')}
        </p>
      </div>

      <Notice variant="info">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>{t('publicPages.legal.consentProofNote', { version: CURRENT_TERMS_VERSION })}</span>
          <Link to="/register">
            <Button size="sm" iconRight="arrow">
              {t('publicPages.legal.registerWithConsentCta')}
            </Button>
          </Link>
        </div>
      </Notice>

      <Tabs
        value={activeSlug}
        onChange={(nextSlug) => navigate(`/legal/${nextSlug}`)}
        ariaLabel={t('publicPages.legal.title')}
        items={tabItems}
      />
    </div>
  );
}
