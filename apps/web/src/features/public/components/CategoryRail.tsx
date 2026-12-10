import { useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';

import type { PublicCategoryItem } from '../api';

const SCROLL_KEY = 'cvc-category-rail-scroll';

/**
 * H1.3 — "Ngành hàng" rail (PDF page 3).
 *  - Desktop: vertical list that scrolls on its own and keeps its scroll
 *    position after a category is picked (also across remounts in the tab).
 *  - Mobile: horizontally swipeable chips (PDF page 9).
 */
export function CategoryRail({
  categories,
  activeSlug,
  onSelect,
  className,
}: {
  categories: PublicCategoryItem[];
  activeSlug: string;
  onSelect: (slug: string) => void;
  className?: string;
}) {
  const { t } = useTranslation();
  const listRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const node = listRef.current;
    if (!node) return;
    const saved = Number(window.sessionStorage.getItem(SCROLL_KEY) ?? '0');
    if (saved > 0) node.scrollTop = saved;
  }, [categories.length]);

  const items = [
    { slug: '', name: t('publicPages.discovery.allCategories'), count: null as number | null },
    ...categories.map((c) => ({ slug: c.slug, name: c.name, count: c.productCount })),
  ];

  return (
    <>
      {/* Desktop vertical rail */}
      <aside
        aria-label={t('publicPages.discovery.categoriesHeading')}
        className={cn(
          'hidden flex-col overflow-hidden rounded-lg border border-line bg-surface lg:flex',
          className,
        )}
      >
        <h2 className="border-b border-line px-4 py-3 text-sm font-extrabold text-ink">
          {t('publicPages.discovery.categoriesHeading')}
        </h2>
        <div
          ref={listRef}
          data-testid="category-rail-list"
          role="group"
          aria-label={t('publicPages.discovery.categoriesHeading')}
          onScroll={(e) =>
            window.sessionStorage.setItem(SCROLL_KEY, String(e.currentTarget.scrollTop))
          }
          className="max-h-[340px] flex-1 overflow-y-auto overscroll-contain py-1"
        >
          {items.map((item) => {
            const active = item.slug === activeSlug;
            return (
              <button
                key={item.slug || '__all'}
                type="button"
                aria-pressed={active}
                onClick={() => onSelect(item.slug)}
                className={cn(
                  'flex w-full items-center justify-between gap-2 px-4 py-2 text-left text-[13px] transition-colors focus-visible:bg-surface-alt focus-visible:outline-none',
                  active
                    ? 'bg-mint font-bold text-teal'
                    : 'text-ink hover:bg-surface-alt hover:text-teal',
                )}
              >
                <span className="truncate">{item.name}</span>
                {item.count !== null ? (
                  <span className="shrink-0 text-[11px] text-muted">{item.count}</span>
                ) : (
                  <span aria-hidden className="text-muted">
                    ›
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </aside>

      {/* Mobile / tablet horizontal chips */}
      <div
        role="group"
        aria-label={t('publicPages.discovery.categoriesHeading')}
        data-testid="category-chip-strip"
        className="-mx-4 flex snap-x gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] lg:hidden"
      >
        {items.map((item) => {
          const active = item.slug === activeSlug;
          return (
            <button
              key={item.slug || '__all'}
              type="button"
              aria-pressed={active}
              onClick={() => onSelect(item.slug)}
              className={cn(
                'shrink-0 snap-start rounded-full border px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors',
                active
                  ? 'border-teal bg-teal text-white'
                  : 'border-line bg-surface text-ink hover:border-teal/60',
              )}
            >
              {item.name}
            </button>
          );
        })}
      </div>
    </>
  );
}
