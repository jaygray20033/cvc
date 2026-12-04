import { useQuery } from '@tanstack/react-query';
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { Icon } from '@/components/icons/Icon';
import { buildFaqJsonLd, buildOrganizationJsonLd, SeoHead } from '@/components/seo/SeoHead';
import { Button, Card, IconButton, Notice, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';

import { publicApi } from './api';
import { PartnerBannerStrip } from './components/PartnerBannerStrip';
import { ProductCard } from './components/ProductCard';

function getInitialReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export default function PublicLandingPage() {
  const { t } = useTranslation();
  const carouselRef = useRef<HTMLDivElement | null>(null);

  const [slide, setSlide] = useState(0);
  const [manualPaused, setManualPaused] = useState<boolean>(getInitialReducedMotion);
  const [hovering, setHovering] = useState(false);
  const [focusedWithin, setFocusedWithin] = useState(false);
  const [docHidden, setDocHidden] = useState(false);

  const slides = [
    {
      img: '/assets/banners/service-1.webp',
      alt: t('home.banner1Alt'),
      title: t('services.sourcing'),
      desc: t('services.sourcingDesc'),
      ctaLabel: t('publicPages.home.serviceCtaSourcing'),
      to: '/market',
    },
    {
      img: '/assets/banners/service-2.webp',
      alt: t('home.banner2Alt'),
      title: t('services.purchasing'),
      desc: t('services.purchasingDesc'),
      ctaLabel: t('publicPages.home.serviceCtaPurchasing'),
      to: '/services?tab=purchasing',
    },
    {
      img: '/assets/banners/service-3.webp',
      alt: t('home.banner3Alt'),
      title: t('services.consignment'),
      desc: t('services.consignmentDesc'),
      ctaLabel: t('publicPages.home.serviceCtaConsignment'),
      to: '/services?tab=consignment',
    },
  ];

  useEffect(() => {
    const onVisibility = () => setDocHidden(document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => {
      if (e.matches) setManualPaused(true);
    };
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const effectivelyPaused = manualPaused || hovering || focusedWithin || docHidden;

  useEffect(() => {
    if (effectivelyPaused) return undefined;
    const id = setInterval(() => {
      setSlide((prev) => (prev + 1) % slides.length);
    }, 6000);
    return () => clearInterval(id);
  }, [effectivelyPaused, slides.length]);

  const handleCarouselKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      setManualPaused(true);
      setSlide((prev) => (prev + 1) % slides.length);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setManualPaused(true);
      setSlide((prev) => (prev - 1 + slides.length) % slides.length);
    }
  };

  const featuredQuery = useQuery({
    queryKey: ['public', 'featured-products'],
    queryFn: ({ signal }) => publicApi.listProducts({ limit: 4, page: 1 }, signal),
  });

  const bannersQuery = useQuery({
    queryKey: ['public', 'partner-banners', 'home'],
    queryFn: ({ signal }) => publicApi.listPartnerBanners(undefined, signal),
  });

  const faqItems = useMemo(
    () => [
      { question: t('publicPages.home.faq1Q'), answer: t('publicPages.home.faq1A') },
      { question: t('publicPages.home.faq2Q'), answer: t('publicPages.home.faq2A') },
      { question: t('publicPages.home.faq3Q'), answer: t('publicPages.home.faq3A') },
      { question: t('publicPages.home.faq4Q'), answer: t('publicPages.home.faq4A') },
    ],
    [t],
  );

  const jsonLd = useMemo(
    () => [
      buildOrganizationJsonLd({
        name: t('brand.name'),
        legalName: t('brand.companyLegal'),
        description: t('publicPages.home.seoDesc'),
        email: 'support@cvc.vn',
        telephone: '19006868',
      }),
      buildFaqJsonLd(faqItems),
    ],
    [faqItems, t],
  );

  const current = slides[slide] ?? slides[0];

  return (
    <div className="space-y-14 py-8">
      <SeoHead
        title={t('publicPages.home.seoTitle')}
        description={t('publicPages.home.seoDesc')}
        canonicalPath="/"
        jsonLd={jsonLd}
      />

      {/* Hero + 3-service banner carousel */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12">
          <div className="space-y-5 lg:col-span-5">
            <div className="inline-flex items-center gap-2 text-[11px] font-bold tracking-widest uppercase text-teal">
              <span aria-hidden="true" className="h-0.5 w-5 bg-teal" />
              {t('home.heroEyebrow')}
            </div>
            <h1 className="text-3xl font-extrabold leading-tight sm:text-4xl">
              {t('home.heroTitle')}
            </h1>
            <p className="text-sm leading-relaxed text-muted">{t('home.heroSubtitle')}</p>
            <div className="flex flex-wrap items-center gap-3">
              <Link to="/register">
                <Button size="lg" iconRight="arrow">
                  {t('home.ctaStart')}
                </Button>
              </Link>
              <Link to="/market">
                <Button variant="secondary" size="lg" icon="search">
                  {t('home.ctaExplore')}
                </Button>
              </Link>
            </div>
          </div>

          <div
            ref={carouselRef}
            role="region"
            aria-roledescription="carousel"
            aria-label={t('services.chooserAria')}
            tabIndex={0}
            onKeyDown={handleCarouselKeyDown}
            onMouseEnter={() => setHovering(true)}
            onMouseLeave={() => setHovering(false)}
            onFocusCapture={() => setFocusedWithin(true)}
            onBlurCapture={(e) => {
              if (!carouselRef.current?.contains(e.relatedTarget as Node | null)) {
                setFocusedWithin(false);
              }
            }}
            className="rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-teal lg:col-span-7"
          >
            <div className="relative overflow-hidden rounded-xl border border-line bg-surface shadow-elevated">
              <Link to={current.to} className="block">
                <img
                  src={current.img}
                  alt={current.alt}
                  width={1440}
                  height={576}
                  loading="eager"
                  decoding="async"
                  className="aspect-[2.45/1] w-full object-cover"
                />
              </Link>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface px-4 py-3">
                <div className="min-w-0" aria-live="polite">
                  <div className="text-sm font-bold text-ink">{current.title}</div>
                  <div className="truncate text-xs text-muted">{current.desc}</div>
                  <span className="sr-only">
                    {t('publicPages.home.slideCountAria', {
                      current: slide + 1,
                      total: slides.length,
                    })}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <IconButton
                    size="sm"
                    icon="chevronLeft"
                    aria-label={t('home.prevSlide')}
                    onClick={() => {
                      setManualPaused(true);
                      setSlide((s) => (s - 1 + slides.length) % slides.length);
                    }}
                  />
                  <IconButton
                    size="sm"
                    icon="chevronRight"
                    aria-label={t('home.nextSlide')}
                    onClick={() => {
                      setManualPaused(true);
                      setSlide((s) => (s + 1) % slides.length);
                    }}
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setManualPaused((p) => !p)}
                    aria-label={
                      effectivelyPaused ? t('home.resumeCarousel') : t('home.pauseCarousel')
                    }
                  >
                    {effectivelyPaused ? '▶' : '❚❚'}
                  </Button>
                </div>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2.5">
              {slides.map((s, idx) => (
                <button
                  key={s.to}
                  type="button"
                  aria-pressed={idx === slide}
                  onClick={() => {
                    setManualPaused(true);
                    setSlide(idx);
                  }}
                  className={cn(
                    'rounded-md border px-3 py-2.5 text-left transition',
                    idx === slide
                      ? 'border-teal bg-mint font-bold text-teal'
                      : 'border-line bg-surface text-ink hover:border-teal/60',
                  )}
                >
                  <div className="text-xs font-bold">{s.title}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 3 core service cards + prominent risk disclosure */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
          {[
            {
              icon: 'globe' as const,
              title: t('services.sourcing'),
              desc: t('services.sourcingDesc'),
              cta: t('publicPages.home.serviceCtaSourcing'),
              to: '/market',
            },
            {
              icon: 'box' as const,
              title: t('services.purchasing'),
              desc: t('services.purchasingDesc'),
              cta: t('publicPages.home.serviceCtaPurchasing'),
              to: '/services?tab=purchasing',
            },
            {
              icon: 'store' as const,
              title: t('services.consignment'),
              desc: t('services.consignmentDesc'),
              cta: t('publicPages.home.serviceCtaConsignment'),
              to: '/services?tab=consignment',
            },
          ].map((card) => (
            <Card key={card.to} className="flex flex-col justify-between gap-4">
              <div>
                <div className="mb-3 inline-flex h-11 w-11 items-center justify-center rounded-lg bg-mint text-teal">
                  <Icon name={card.icon} size={22} />
                </div>
                <h2 className="text-lg font-bold text-ink">{card.title}</h2>
                <p className="mt-2 text-xs leading-relaxed text-muted">{card.desc}</p>
              </div>
              <Link to={card.to} className="text-xs font-bold text-teal hover:underline">
                {card.cta} →
              </Link>
            </Card>
          ))}
        </div>

        <Notice variant="warning" title={t('home.riskBannerTitle')} className="mt-8">
          {t('home.riskBannerBody')}
        </Notice>
      </section>

      {/* 4-step end-to-end process */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="mb-6 max-w-2xl">
          <div className="text-[11px] font-bold tracking-widest uppercase text-teal">
            {t('publicPages.home.howEyebrow')}
          </div>
          <h2 className="mt-1 text-2xl font-extrabold text-ink">
            {t('publicPages.home.howTitle')}
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-muted">
            {t('publicPages.home.howSubtitle')}
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { title: t('publicPages.home.step1Title'), desc: t('publicPages.home.step1Desc') },
            { title: t('publicPages.home.step2Title'), desc: t('publicPages.home.step2Desc') },
            { title: t('publicPages.home.step3Title'), desc: t('publicPages.home.step3Desc') },
            { title: t('publicPages.home.step4Title'), desc: t('publicPages.home.step4Desc') },
          ].map((step) => (
            <Card key={step.title} className="space-y-2">
              <h3 className="text-sm font-bold text-ink">{step.title}</h3>
              <p className="text-xs leading-relaxed text-muted">{step.desc}</p>
            </Card>
          ))}
        </div>
      </section>

      {/* Featured public catalog products */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-2xl font-extrabold text-ink">
              {t('publicPages.home.featuredTitle')}
            </h2>
            <p className="mt-1 text-xs text-muted">{t('publicPages.home.featuredSubtitle')}</p>
          </div>
          <Link to="/market">
            <Button variant="secondary" size="sm" iconRight="arrow">
              {t('publicPages.home.viewAllCatalog')}
            </Button>
          </Link>
        </div>

        {featuredQuery.isLoading ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Skeleton className="h-64" />
            <Skeleton className="h-64" />
            <Skeleton className="h-64" />
            <Skeleton className="h-64" />
          </div>
        ) : featuredQuery.data && featuredQuery.data.items.length > 0 ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {featuredQuery.data.items.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        ) : null}
      </section>

      {/* Partner banners */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="mb-4">
          <h2 className="text-xl font-extrabold text-ink">{t('publicPages.home.partnersTitle')}</h2>
          <p className="mt-1 text-xs text-muted">{t('publicPages.home.partnersSubtitle')}</p>
        </div>
        {bannersQuery.data && bannersQuery.data.items.length > 0 ? (
          <PartnerBannerStrip banners={bannersQuery.data.items} />
        ) : (
          <p className="text-xs text-muted">{t('publicPages.home.partnersEmpty')}</p>
        )}
      </section>

      {/* Concise FAQ + Showroom callout */}
      <section className="mx-auto max-w-7xl space-y-8 px-4 sm:px-6">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-7">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-xl font-extrabold text-ink">{t('publicPages.home.faqTitle')}</h2>
              <Link to="/contact#faq" className="text-xs font-bold text-teal hover:underline">
                {t('publicPages.home.faqViewAll')} →
              </Link>
            </div>
            <div className="space-y-2.5">
              {faqItems.map((item) => (
                <details
                  key={item.question}
                  className="rounded-lg border border-line bg-surface p-4 text-xs"
                >
                  <summary className="cursor-pointer font-bold text-ink">{item.question}</summary>
                  <p className="mt-2 leading-relaxed text-muted">{item.answer}</p>
                </details>
              ))}
            </div>
          </div>

          <Card className="flex flex-col justify-between gap-4 bg-mint/40 lg:col-span-5">
            <div className="space-y-2">
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-teal text-white">
                <Icon name="store" size={20} />
              </div>
              <h2 className="text-lg font-extrabold text-ink">
                {t('publicPages.home.showroomBannerTitle')}
              </h2>
              <p className="text-xs leading-relaxed text-muted">
                {t('publicPages.home.showroomBannerBody')}
              </p>
            </div>
            <div>
              <Link to="/showroom">
                <Button iconRight="arrow">{t('publicPages.home.showroomBannerCta')}</Button>
              </Link>
            </div>
          </Card>
        </div>
      </section>
    </div>
  );
}
