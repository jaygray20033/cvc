import { type ReactNode, type UIEvent, useMemo, useState } from 'react';

import { cn } from '@/lib/cn';
import { runtimeConfig } from '@/runtime-config';

// F58 & F59 — Responsive AVIF/WebP <picture> with srcset + lazy loading, and
// windowed VirtualList to prevent excessive DOM rendering on long lists.

export interface ResponsiveImageProps {
  fileObjectId?: string | null;
  fallbackSrc?: string | null;
  alt: string;
  sizes?: string;
  priority?: boolean;
  className?: string;
}

function buildPublicVariantUrl(fileObjectId: string, variant: string): string {
  const base = runtimeConfig.apiUrl.replace(/\/+$/, '');
  return `${base}/api/v1/files/public/${encodeURIComponent(fileObjectId)}/${variant}`;
}

export function ResponsiveImage({
  fileObjectId,
  fallbackSrc,
  alt,
  sizes = '(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw',
  priority = false,
  className,
}: ResponsiveImageProps) {
  const baseSrc =
    fallbackSrc ?? (fileObjectId ? buildPublicVariantUrl(fileObjectId, 'md.webp') : null);

  if (!baseSrc) return null;

  if (fileObjectId) {
    const avifSrcSet = [
      `${buildPublicVariantUrl(fileObjectId, 'sm.avif')} 400w`,
      `${buildPublicVariantUrl(fileObjectId, 'md.avif')} 800w`,
      `${buildPublicVariantUrl(fileObjectId, 'lg.avif')} 1600w`,
    ].join(', ');
    const webpSrcSet = [
      `${buildPublicVariantUrl(fileObjectId, 'sm.webp')} 400w`,
      `${buildPublicVariantUrl(fileObjectId, 'md.webp')} 800w`,
      `${buildPublicVariantUrl(fileObjectId, 'lg.webp')} 1600w`,
    ].join(', ');

    return (
      <picture>
        <source type="image/avif" srcSet={avifSrcSet} sizes={sizes} />
        <source type="image/webp" srcSet={webpSrcSet} sizes={sizes} />
        <img
          src={baseSrc}
          alt={alt}
          loading={priority ? 'eager' : 'lazy'}
          decoding="async"
          {...({ fetchpriority: priority ? 'high' : 'auto' } as Record<string, string>)}
          className={className}
        />
      </picture>
    );
  }

  return (
    <img
      src={baseSrc}
      alt={alt}
      loading={priority ? 'eager' : 'lazy'}
      decoding="async"
      {...({ fetchpriority: priority ? 'high' : 'auto' } as Record<string, string>)}
      className={className}
    />
  );
}

export interface VirtualListProps<T> {
  items: readonly T[];
  itemHeight: number;
  height: number;
  overscan?: number;
  getKey: (item: T, index: number) => string;
  renderItem: (item: T, index: number) => ReactNode;
  className?: string;
  ariaLabel?: string;
}

export function VirtualList<T>({
  items,
  itemHeight,
  height,
  overscan = 4,
  getKey,
  renderItem,
  className,
  ariaLabel,
}: VirtualListProps<T>) {
  const [scrollTop, setScrollTop] = useState(0);

  const { startIndex, endIndex, totalHeight, offsetY } = useMemo(() => {
    const safeItemH = Math.max(1, itemHeight);
    const total = items.length * safeItemH;
    const rawStart = Math.floor(scrollTop / safeItemH) - overscan;
    const start = Math.max(0, rawStart);
    const visibleCount = Math.ceil(height / safeItemH) + overscan * 2;
    const end = Math.min(items.length, start + visibleCount);
    return {
      startIndex: start,
      endIndex: end,
      totalHeight: total,
      offsetY: start * safeItemH,
    };
  }, [height, itemHeight, items.length, overscan, scrollTop]);

  const visibleSlice = items.slice(startIndex, endIndex);

  const handleScroll = (e: UIEvent<HTMLDivElement>) => {
    setScrollTop(e.currentTarget.scrollTop);
  };

  return (
    <div
      role="region"
      aria-label={ariaLabel}
      onScroll={handleScroll}
      style={{ height, overflowY: 'auto', position: 'relative' }}
      className={cn('rounded-md border border-line bg-surface', className)}
    >
      <div style={{ height: totalHeight, position: 'relative', width: '100%' }}>
        <div
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            transform: `translateY(${offsetY}px)`,
          }}
        >
          {visibleSlice.map((item, idx) => {
            const actualIndex = startIndex + idx;
            return (
              <div
                key={getKey(item, actualIndex)}
                style={{ height: itemHeight }}
                data-virtual-index={actualIndex}
              >
                {renderItem(item, actualIndex)}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
