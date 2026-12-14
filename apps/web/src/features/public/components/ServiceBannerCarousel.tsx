import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { IconButton } from '@/components/ui';
import { cn } from '@/lib/cn';

function getInitialReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * H1.3 / F13 — Top-of-page 3-service banner (PDF page 1): Tìm nguồn hàng,
 * Mua hộ, Bán giùm. Auto-advances, pauses on hover/focus/hidden tab/reduced
 * motion, supports ← → keys, and stops once the visitor takes control.
 */
export function ServiceBannerCarousel() {
  const { t } = useTranslation();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [slide, setSlide] = useState(0);
  const [manualPaused, setManualPaused] = useState<boolean>(getInitialReducedMotion);
  const [hovering, setHovering] = useState(false);
  const [focusedWithin, setFocusedWithin] = useState(false);
  const [docHidden, setDocHidden] = useState(false);

  const slides = [
    {
      key: 'sourcing',
      img: '/assets/banners/service-1.webp',
      alt: t('home.banner1Alt'),
      title: t('services.sourcing'),
      desc: t('services.sourcingDesc'),
      ctaLabel: t('publicPages.home.serviceCtaSourcing'),
      to: '/market',
    },
    {
      key: 'purchasing',
      img: '/assets/banners/service-2.webp',
      alt: t('home.banner2Alt'),
      title: t('services.purchasing'),
      desc: t('services.purchasingDesc'),
      ctaLabel: t('publicPages.home.serviceCtaPurchasing'),
      to: '/services?tab=purchasing',
    },
    {
      key: 'consignment',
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
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => {
      if (e.matches) setManualPaused(true);
    };
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const paused = manualPaused || hovering || focusedWithin || docHidden;

  useEffect(() => {
    if (paused) return undefined;
    const id = setInterval(() => setSlide((prev) => (prev + 1) % slides.length), 6000);
    return () => clearInterval(id);
  }, [paused, slides.length]);

  const go = (next: number) => {
    setManualPaused(true);
    setSlide((next + slides.length) % slides.length);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      go(slide + 1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      go(slide - 1);
    }
  };

  const current = slides[slide] ?? slides[0];

  return (
    <div
      ref={rootRef}
      role="region"
      aria-roledescription="carousel"
      aria-label={t('services.chooserAria')}
      data-testid="service-banner-carousel"
      tabIndex={0}
      onKeyDown={onKeyDown}
      onMouseEnter={() => setHovering(true)}
      onMouseLeave={() => setHovering(false)}
      onFocusCapture={() => setFocusedWithin(true)}
      onBlurCapture={(e) => {
        if (!rootRef.current?.contains(e.relatedTarget as Node | null)) setFocusedWithin(false);
      }}
      className="rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-teal"
    >
      <div className="relative overflow-hidden rounded-xl border border-line bg-surface-alt shadow-card">
        <Link
          to={current.to}
          className="block"
          aria-label={`${current.title} — ${current.ctaLabel}`}
        >
          <img
            src={current.img}
            alt={current.alt}
            width={1440}
            height={576}
            loading="eager"
            fetchPriority="high"
            decoding="async"
            className="aspect-[5/2] w-full object-contain"
          />
        </Link>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface px-3 py-2 sm:px-4">
          <div className="max-w-xl" aria-live="polite">
            <h2 className="text-sm font-extrabold leading-tight text-ink sm:text-base">
              {current.title}
            </h2>
            <p className="mt-1 hidden text-xs leading-relaxed text-muted sm:block">
              {current.desc}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <IconButton
              size="sm"
              icon="chevronLeft"
              aria-label={t('home.prevSlide')}
              onClick={() => go(slide - 1)}
            />
            <IconButton
              size="sm"
              icon="chevronRight"
              aria-label={t('home.nextSlide')}
              onClick={() => go(slide + 1)}
            />
            <button
              type="button"
              onClick={() => setManualPaused((p) => !p)}
              aria-label={paused ? t('home.resumeCarousel') : t('home.pauseCarousel')}
              aria-pressed={paused}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-line bg-surface text-xs font-bold text-ink hover:border-teal"
            >
              {paused ? '▶' : '❚❚'}
            </button>
            <Link
              to={current.to}
              className="ml-1 hidden rounded-md bg-teal px-3.5 py-2 text-xs font-bold text-white hover:opacity-90 sm:inline-flex"
            >
              {current.ctaLabel} →
            </Link>
          </div>
        </div>
      </div>

      <div className="mt-2.5 grid grid-cols-3 gap-2" role="group">
        {slides.map((s, idx) => (
          <button
            key={s.key}
            type="button"
            aria-pressed={idx === slide}
            aria-label={t('publicPages.home.slideCountAria', {
              current: idx + 1,
              total: slides.length,
            })}
            onClick={() => go(idx)}
            className={cn(
              'rounded-md border px-2 py-2 text-center text-xs font-bold transition sm:px-3 sm:text-left',
              idx === slide
                ? 'border-teal bg-mint text-teal'
                : 'border-line bg-surface text-ink hover:border-teal/60',
            )}
          >
            {s.title}
          </button>
        ))}
      </div>
    </div>
  );
}
