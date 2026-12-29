import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Icon } from '@/components/icons/Icon';
import { cn } from '@/lib/cn';

export type DiscoveryMode = 'goods' | 'suppliers';

/**
 * H1.3 — Prominent 2-tab search (PDF page 2): "Nguồn hàng" (default) and
 * "Nhà cung cấp". Wide on desktop (max 1120px, ≥ 82px tall). When the big bar
 * scrolls away a compact copy sticks under the header.
 */
export function DiscoverySearchBar({
  mode,
  query,
  onModeChange,
  onSearch,
}: {
  mode: DiscoveryMode;
  query: string;
  onModeChange: (mode: DiscoveryMode) => void;
  onSearch: (query: string) => void;
}) {
  const { t } = useTranslation();
  const [value, setValue] = useState(query);
  const [showSticky, setShowSticky] = useState(false);
  const mainRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => setValue(query), [query]);

  useEffect(() => {
    const node = mainRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(
      ([entry]) => setShowSticky(!entry.isIntersecting && entry.boundingClientRect.top < 0),
      { threshold: 0 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const placeholder =
    mode === 'goods'
      ? t('publicPages.discovery.searchGoodsPlaceholder')
      : t('publicPages.discovery.searchSuppliersPlaceholder');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSearch(value.trim());
  };

  const form = (compact: boolean) => (
    <form
      role="search"
      onSubmit={submit}
      className={cn(
        'flex w-full items-stretch overflow-hidden rounded-xl border-2 border-teal bg-surface',
        compact ? 'min-h-[46px]' : 'min-h-[60px] sm:min-h-[82px]',
      )}
    >
      <label className="flex min-w-0 flex-1 items-center gap-3 px-4">
        <Icon name="search" size={compact ? 18 : 22} className="text-muted" />
        <span className="sr-only">{placeholder}</span>
        <input
          type="search"
          name="query"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={placeholder}
          autoComplete="off"
          enterKeyHint="search"
          data-testid={compact ? 'discovery-search-compact' : 'discovery-search-input'}
          className={cn(
            'w-full min-w-0 bg-transparent text-ink outline-none placeholder:text-muted',
            compact ? 'text-sm' : 'text-sm sm:text-base',
          )}
        />
      </label>
      <button
        type="submit"
        className={cn(
          'shrink-0 bg-teal font-bold text-white transition-opacity hover:opacity-90',
          compact ? 'px-4 text-xs' : 'px-5 text-sm sm:px-8 sm:text-base',
        )}
      >
        {t('publicPages.discovery.searchAction')}
      </button>
    </form>
  );

  return (
    <>
      <div ref={mainRef} className="mx-auto w-full max-w-[1120px]" data-testid="discovery-search">
        <div
          role="tablist"
          aria-label={t('publicPages.discovery.scopeAria')}
          className="mb-2 flex gap-1"
        >
          {(['goods', 'suppliers'] as const).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={mode === key}
              data-testid={`discovery-tab-${key}`}
              onClick={() => onModeChange(key)}
              className={cn(
                'rounded-t-lg px-4 py-2 text-sm font-bold transition-colors sm:px-6',
                mode === key
                  ? 'bg-teal text-white'
                  : 'text-muted hover:bg-surface-alt hover:text-ink',
              )}
            >
              {key === 'goods'
                ? t('publicPages.discovery.tabGoods')
                : t('publicPages.discovery.tabSuppliers')}
            </button>
          ))}
        </div>
        {form(false)}
      </div>

      {showSticky ? (
        <div
          data-testid="discovery-sticky-search"
          className="fixed inset-x-0 top-[108px] z-20 border-b border-line bg-surface/95 px-4 py-2 shadow-card backdrop-blur lg:top-[68px] [@media(max-height:480px)]:hidden"
        >
          <div className="mx-auto max-w-[1120px]">{form(true)}</div>
        </div>
      ) : null}
    </>
  );
}
