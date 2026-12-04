import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { Icon } from '@/components/icons/Icon';
import { Button, Card, IconButton, Notice } from '@/components/ui';
import { cn } from '@/lib/cn';

export default function PublicLandingPage() {
  const { t } = useTranslation();
  const [slide, setSlide] = useState(0);
  const [paused, setPaused] = useState(false);

  const slides = [
    {
      img: '/assets/banners/service-1.webp',
      alt: t('home.banner1Alt'),
      title: t('services.sourcing'),
      desc: t('services.sourcingDesc'),
      to: '/market',
    },
    {
      img: '/assets/banners/service-2.webp',
      alt: t('home.banner2Alt'),
      title: t('services.purchasing'),
      desc: t('services.purchasingDesc'),
      to: '/campaigns',
    },
    {
      img: '/assets/banners/service-3.webp',
      alt: t('home.banner3Alt'),
      title: t('services.consignment'),
      desc: t('services.consignmentDesc'),
      to: '/consignment',
    },
  ];

  useEffect(() => {
    if (paused) return undefined;
    const id = setInterval(() => {
      setSlide((prev) => (prev + 1) % slides.length);
    }, 6000);
    return () => clearInterval(id);
  }, [paused, slides.length]);

  const current = slides[slide] ?? slides[0];

  return (
    <div className="space-y-12 py-8">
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
            aria-roledescription="carousel"
            aria-label={t('services.chooserAria')}
            onMouseEnter={() => setPaused(true)}
            onMouseLeave={() => setPaused(false)}
            className="lg:col-span-7"
          >
            <div className="relative overflow-hidden rounded-xl border border-line bg-surface shadow-elevated">
              <Link to={current.to} className="block">
                <img
                  src={current.img}
                  alt={current.alt}
                  width={1440}
                  height={576}
                  className="aspect-[2.45/1] w-full object-cover"
                />
              </Link>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface px-4 py-3">
                <div className="min-w-0">
                  <div className="text-sm font-bold text-ink">{current.title}</div>
                  <div className="truncate text-xs text-muted">{current.desc}</div>
                </div>
                <div className="flex items-center gap-1.5">
                  <IconButton
                    size="sm"
                    icon="chevronLeft"
                    aria-label={t('home.prevSlide')}
                    onClick={() => {
                      setPaused(true);
                      setSlide((s) => (s - 1 + slides.length) % slides.length);
                    }}
                  />
                  <IconButton
                    size="sm"
                    icon="chevronRight"
                    aria-label={t('home.nextSlide')}
                    onClick={() => {
                      setPaused(true);
                      setSlide((s) => (s + 1) % slides.length);
                    }}
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setPaused((p) => !p)}
                    aria-label={paused ? t('home.resumeCarousel') : t('home.pauseCarousel')}
                  >
                    {paused ? '▶' : '❚❚'}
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
                    setPaused(true);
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

      <section className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
          {[
            {
              icon: 'globe' as const,
              title: t('services.sourcing'),
              desc: t('services.sourcingDesc'),
              to: '/market',
            },
            {
              icon: 'box' as const,
              title: t('services.purchasing'),
              desc: t('services.purchasingDesc'),
              to: '/campaigns',
            },
            {
              icon: 'store' as const,
              title: t('services.consignment'),
              desc: t('services.consignmentDesc'),
              to: '/consignment',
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
                {card.title} →
              </Link>
            </Card>
          ))}
        </div>

        <Notice variant="warning" title={t('home.riskBannerTitle')} className="mt-8">
          {t('home.riskBannerBody')}
        </Notice>
      </section>
    </div>
  );
}
