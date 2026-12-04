import { CAMPAIGN_STAGE_ORDER, ORDER_DISPLAY_STAGES } from '@cvc/shared';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';

import { Icon } from '@/components/icons/Icon';
import { SeoHead } from '@/components/seo/SeoHead';
import { Badge, Button, Card, Notice, Stepper, Tabs } from '@/components/ui';

export default function ServicesGuidePage() {
  const { t } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get('tab');
  const activeTab =
    rawTab === 'purchasing' || rawTab === 'consignment' || rawTab === 'sourcing' ? rawTab : 'all';

  const sourcingStageLabels = [
    t('publicPages.servicesGuide.sourcingStage1'),
    t('publicPages.servicesGuide.sourcingStage2'),
    t('publicPages.servicesGuide.sourcingStage3'),
    t('publicPages.servicesGuide.sourcingStage4'),
    t('publicPages.servicesGuide.sourcingStage5'),
    t('publicPages.servicesGuide.sourcingStage6'),
    t('publicPages.servicesGuide.sourcingStage7'),
    t('publicPages.servicesGuide.sourcingStage8'),
  ];

  const purchasingStepLabels = [
    t('publicPages.servicesGuide.purchasingStep1'),
    t('publicPages.servicesGuide.purchasingStep2'),
    t('publicPages.servicesGuide.purchasingStep3'),
    t('publicPages.servicesGuide.purchasingStep4'),
    t('publicPages.servicesGuide.purchasingStep5'),
    t('publicPages.servicesGuide.purchasingStep6'),
    t('publicPages.servicesGuide.purchasingStep7'),
  ];

  const sourcingSteps = ORDER_DISPLAY_STAGES.map((stage, idx) => ({
    key: stage.key,
    label: sourcingStageLabels[idx] ?? stage.label,
    state: (idx === 0 ? 'current' : 'pending') as 'current' | 'pending',
  }));

  const purchasingSteps = CAMPAIGN_STAGE_ORDER.map((code, idx) => ({
    key: code,
    label: purchasingStepLabels[idx] ?? code,
    state: (idx === 0 ? 'current' : 'pending') as 'current' | 'pending',
  }));

  const sourcingSection = (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-mint text-teal">
            <Icon name="globe" size={20} />
          </span>
          <div>
            <h2 className="text-lg font-extrabold text-ink">
              {t('publicPages.servicesGuide.sourcingHeading')}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              {t('publicPages.servicesGuide.sourcingSummary')}
            </p>
          </div>
        </div>
        <Badge tone="teal">8</Badge>
      </div>

      <Stepper steps={sourcingSteps} ariaLabel={t('publicPages.servicesGuide.sourcingHeading')} />

      <p className="rounded-md bg-surface-alt p-3 text-xs leading-relaxed text-ink">
        {t('publicPages.servicesGuide.sourcingCondition')}
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <Link to="/register?intent=buyer">
          <Button iconRight="arrow">{t('publicPages.servicesGuide.sourcingCta')}</Button>
        </Link>
        <Link to="/market">
          <Button variant="secondary" icon="search">
            {t('home.ctaExplore')}
          </Button>
        </Link>
      </div>
    </Card>
  );

  const purchasingSection = (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-mint text-teal">
            <Icon name="box" size={20} />
          </span>
          <div>
            <h2 className="text-lg font-extrabold text-ink">
              {t('publicPages.servicesGuide.purchasingHeading')}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              {t('publicPages.servicesGuide.purchasingSummary')}
            </p>
          </div>
        </div>
        <Badge tone="blue">7</Badge>
      </div>

      <Stepper
        steps={purchasingSteps}
        ariaLabel={t('publicPages.servicesGuide.purchasingHeading')}
      />

      <p className="rounded-md bg-surface-alt p-3 text-xs leading-relaxed text-ink">
        {t('publicPages.servicesGuide.purchasingCondition')}
      </p>

      <Notice variant="info" title={t('publicPages.servicesGuide.illustrativeTitle')}>
        {t('publicPages.servicesGuide.illustrativeBody')}
      </Notice>

      <Notice variant="warning" title={t('publicPages.servicesGuide.riskNoticeTitle')}>
        {t('publicPages.servicesGuide.riskNoticeBody')}
      </Notice>

      <div className="flex flex-wrap items-center gap-3">
        <Link to="/register?intent=participant">
          <Button iconRight="arrow">{t('publicPages.servicesGuide.purchasingCta')}</Button>
        </Link>
        <Link to="/legal/purchasing-risk">
          <Button variant="secondary">{t('publicPages.legal.docs.purchasingRisk.tab')}</Button>
        </Link>
      </div>
    </Card>
  );

  const consignmentSection = (
    <Card className="space-y-4">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-mint text-teal">
          <Icon name="store" size={20} />
        </span>
        <div>
          <h2 className="text-lg font-extrabold text-ink">
            {t('publicPages.servicesGuide.consignmentHeading')}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            {t('publicPages.servicesGuide.consignmentSummary')}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {[
          t('publicPages.servicesGuide.consignmentStep1'),
          t('publicPages.servicesGuide.consignmentStep2'),
          t('publicPages.servicesGuide.consignmentStep3'),
          t('publicPages.servicesGuide.consignmentStep4'),
        ].map((stepText) => (
          <div
            key={stepText}
            className="rounded-md border border-line bg-surface-alt/50 p-3.5 text-xs font-medium text-ink"
          >
            {stepText}
          </div>
        ))}
      </div>

      <p className="rounded-md bg-surface-alt p-3 text-xs leading-relaxed text-ink">
        {t('publicPages.servicesGuide.consignmentCondition')}
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <Link to="/register?intent=retailer">
          <Button iconRight="arrow">{t('publicPages.servicesGuide.consignmentCta')}</Button>
        </Link>
        <Link to="/showroom">
          <Button variant="secondary">{t('publicPages.nav.showroom')}</Button>
        </Link>
      </div>
    </Card>
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
      <SeoHead
        title={t('publicPages.servicesGuide.seoTitle')}
        description={t('publicPages.servicesGuide.seoDesc')}
        canonicalPath="/services"
      />

      <div className="max-w-3xl">
        <div className="text-[11px] font-bold tracking-widest uppercase text-teal">
          {t('publicPages.servicesGuide.eyebrow')}
        </div>
        <h1 className="mt-1 text-2xl font-extrabold text-ink sm:text-3xl">
          {t('publicPages.servicesGuide.title')}
        </h1>
        <p className="mt-1.5 text-xs leading-relaxed text-muted">
          {t('publicPages.servicesGuide.subtitle')}
        </p>
      </div>

      <Notice variant="warning" title={t('publicPages.servicesGuide.riskNoticeTitle')}>
        {t('publicPages.servicesGuide.riskNoticeBody')}
      </Notice>

      <Tabs
        value={activeTab}
        onChange={(next) => {
          if (next === 'all') setSearchParams({});
          else setSearchParams({ tab: next });
        }}
        ariaLabel={t('publicPages.servicesGuide.title')}
        items={[
          {
            key: 'all',
            label: t('common.all'),
            content: (
              <div className="space-y-6">
                {sourcingSection}
                {purchasingSection}
                {consignmentSection}
              </div>
            ),
          },
          {
            key: 'sourcing',
            label: t('services.sourcing'),
            content: sourcingSection,
          },
          {
            key: 'purchasing',
            label: t('services.purchasing'),
            content: purchasingSection,
          },
          {
            key: 'consignment',
            label: t('services.consignment'),
            content: consignmentSection,
          },
        ]}
      />
    </div>
  );
}
