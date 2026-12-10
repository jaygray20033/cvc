import { type TouchEvent, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

import { Icon } from '@/components/icons/Icon';
import { cn } from '@/lib/cn';

export interface GalleryImage {
  src: string;
  alt: string;
}

const SWIPE_MIN_X = 45;
const SWIPE_MAX_Y = 65;

function useSwipe(onSwipe: (direction: 1 | -1) => void) {
  const start = useRef<{ x: number; y: number } | null>(null);
  return {
    onTouchStart: (e: TouchEvent) => {
      const touch = e.changedTouches[0];
      if (touch) start.current = { x: touch.clientX, y: touch.clientY };
    },
    onTouchEnd: (e: TouchEvent) => {
      const touch = e.changedTouches[0];
      const origin = start.current;
      start.current = null;
      if (!touch || !origin) return;
      const dx = touch.clientX - origin.x;
      const dy = touch.clientY - origin.y;
      if (Math.abs(dx) > SWIPE_MIN_X && Math.abs(dy) < SWIPE_MAX_Y) onSwipe(dx < 0 ? 1 : -1);
    },
  };
}

/**
 * H1.4 — Alibaba-style product gallery (PDF page 7): vertical thumbnail rail
 * (horizontal on phones), large stage with arrows and "1 / N" counter, swipe
 * on touch, and a full-screen lightbox driven by ← → / Esc.
 */
export function ProductGallery({
  images,
  index,
  onIndexChange,
}: {
  images: GalleryImage[];
  index: number;
  onIndexChange: (index: number) => void;
}) {
  const { t } = useTranslation();
  const [zoomOpen, setZoomOpen] = useState(false);
  const total = images.length;
  const safeIndex = total ? Math.min(Math.max(index, 0), total - 1) : 0;
  const current = images[safeIndex];
  const thumbsRef = useRef<HTMLDivElement | null>(null);

  const step = useCallback(
    (delta: number) => {
      if (!total) return;
      onIndexChange((safeIndex + delta + total) % total);
    },
    [onIndexChange, safeIndex, total],
  );

  const swipe = useSwipe(step);

  useEffect(() => {
    const thumb = thumbsRef.current?.querySelectorAll('button')[safeIndex];
    thumb?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [safeIndex]);

  if (!current) return null;

  return (
    <div
      className="flex flex-col-reverse gap-3 md:flex-row"
      data-testid="product-gallery"
      aria-label={t('publicPages.productDetail.galleryAria')}
    >
      {total > 1 ? (
        <div
          ref={thumbsRef}
          role="group"
          aria-label={t('publicPages.productDetail.chooseImage')}
          className="flex gap-2 overflow-x-auto md:max-h-[480px] md:w-[76px] md:flex-col md:overflow-y-auto md:overflow-x-hidden"
        >
          {images.map((img, i) => (
            <button
              key={`${img.src}-${i}`}
              type="button"
              aria-pressed={i === safeIndex}
              aria-label={t('publicPages.productDetail.viewImageN', { n: i + 1, total })}
              onClick={() => onIndexChange(i)}
              onMouseEnter={() => onIndexChange(i)}
              className={cn(
                'h-16 w-16 shrink-0 overflow-hidden rounded-md border-2 bg-surface-alt transition-colors md:h-[72px] md:w-[72px]',
                i === safeIndex ? 'border-teal' : 'border-transparent hover:border-line',
              )}
            >
              <img src={img.src} alt="" loading="lazy" className="h-full w-full object-cover" />
            </button>
          ))}
        </div>
      ) : null}

      <div className="min-w-0 flex-1">
        <div
          className="relative overflow-hidden rounded-lg border border-line bg-surface-alt"
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') {
              e.preventDefault();
              step(1);
            } else if (e.key === 'ArrowLeft') {
              e.preventDefault();
              step(-1);
            }
          }}
          {...swipe}
        >
          <button
            type="button"
            onClick={() => setZoomOpen(true)}
            aria-label={t('publicPages.productDetail.zoomImage')}
            className="block w-full cursor-zoom-in focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal"
          >
            <img
              src={current.src}
              alt={current.alt}
              decoding="async"
              fetchPriority="high"
              data-testid="product-gallery-main"
              className="aspect-square w-full object-contain"
            />
          </button>

          {total > 1 ? (
            <>
              <button
                type="button"
                onClick={() => step(-1)}
                aria-label={t('home.prevSlide')}
                className="absolute top-1/2 left-2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-surface/90 text-ink shadow-card hover:bg-surface"
              >
                <Icon name="chevronLeft" size={18} />
              </button>
              <button
                type="button"
                onClick={() => step(1)}
                aria-label={t('home.nextSlide')}
                className="absolute top-1/2 right-2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-surface/90 text-ink shadow-card hover:bg-surface"
              >
                <Icon name="chevronRight" size={18} />
              </button>
            </>
          ) : null}

          <span
            aria-live="polite"
            data-testid="product-gallery-counter"
            className="absolute right-2 bottom-2 rounded-full bg-black/60 px-2.5 py-1 text-[11px] font-bold text-white"
          >
            {safeIndex + 1} / {total}
          </span>
          <button
            type="button"
            onClick={() => setZoomOpen(true)}
            aria-label={t('publicPages.productDetail.zoomImage')}
            className="absolute top-2 right-2 inline-flex h-8 w-8 items-center justify-center rounded-md bg-surface/90 text-sm text-ink shadow-card"
          >
            ⛶
          </button>
        </div>
        <div className="mt-1.5 flex justify-between text-[11px] text-muted">
          <span>{t('publicPages.productDetail.imageCount', { count: total })}</span>
          <span className="hidden sm:inline">{t('publicPages.productDetail.zoomHint')}</span>
        </div>
      </div>

      {zoomOpen ? (
        <ProductLightbox
          images={images}
          index={safeIndex}
          onIndexChange={onIndexChange}
          onClose={() => setZoomOpen(false)}
        />
      ) : null}
    </div>
  );
}

export function ProductLightbox({
  images,
  index,
  onIndexChange,
  onClose,
}: {
  images: GalleryImage[];
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const total = images.length;
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const step = useCallback(
    (delta: number) => onIndexChange((index + delta + total) % total),
    [index, onIndexChange, total],
  );
  const swipe = useSwipe(step);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') step(1);
      else if (e.key === 'ArrowLeft') step(-1);
    };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      previous?.focus?.();
    };
  }, [onClose, step]);

  const current = images[index];
  if (!current) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('publicPages.productDetail.lightboxAria')}
      data-testid="product-lightbox"
      className="fixed inset-0 z-50 flex flex-col bg-black/90"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex items-center justify-between px-4 py-3 text-white">
        <span className="text-sm font-bold">
          {index + 1} / {total}
        </span>
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label={t('common.close')}
          className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
        >
          <Icon name="close" size={18} />
        </button>
      </div>
      <div
        className="relative flex flex-1 items-center justify-center px-4 pb-4"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
        {...swipe}
      >
        <img
          src={current.src}
          alt={current.alt}
          className="max-h-full max-w-full rounded-md object-contain"
        />
        {total > 1 ? (
          <>
            <button
              type="button"
              onClick={() => step(-1)}
              aria-label={t('home.prevSlide')}
              className="absolute top-1/2 left-3 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
            >
              <Icon name="chevronLeft" size={22} />
            </button>
            <button
              type="button"
              onClick={() => step(1)}
              aria-label={t('home.nextSlide')}
              className="absolute top-1/2 right-3 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
            >
              <Icon name="chevronRight" size={22} />
            </button>
          </>
        ) : null}
      </div>
      <p className="pb-4 text-center text-[11px] text-white/70">
        {t('publicPages.productDetail.lightboxHint')}
      </p>
    </div>,
    document.body,
  );
}
