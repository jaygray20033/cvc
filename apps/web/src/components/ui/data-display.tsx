import { uploadLimitBytes } from '@cvc/shared';
import {
  type ChangeEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';

import { Icon } from '@/components/icons/Icon';
import { ApiClientError } from '@/lib/api-client';
import { cn } from '@/lib/cn';

import { Modal } from './overlays';
import { Button, EmptyState, Notice, PageSkeleton, Progress } from './primitives';

export interface TabItem {
  key: string;
  label: ReactNode;
  content?: ReactNode;
  disabled?: boolean;
}

export interface TabsProps {
  items: TabItem[];
  value: string;
  onChange: (key: string) => void;
  ariaLabel?: string;
}

export function Tabs({ items, value, onChange, ariaLabel }: TabsProps) {
  const baseId = useId();
  const btnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const enabledKeys = items.filter((i) => !i.disabled).map((i) => i.key);

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>, currentKey: string) => {
    const pos = enabledKeys.indexOf(currentKey);
    if (pos === -1) return;
    let nextKey: string | undefined;
    if (e.key === 'ArrowRight') {
      nextKey = enabledKeys[(pos + 1) % enabledKeys.length];
    } else if (e.key === 'ArrowLeft') {
      nextKey = enabledKeys[(pos - 1 + enabledKeys.length) % enabledKeys.length];
    } else if (e.key === 'Home') {
      nextKey = enabledKeys[0];
    } else if (e.key === 'End') {
      nextKey = enabledKeys[enabledKeys.length - 1];
    }
    if (nextKey) {
      e.preventDefault();
      onChange(nextKey);
      const targetIndex = items.findIndex((item) => item.key === nextKey);
      btnRefs.current[targetIndex]?.focus();
    }
  };

  const activeTab = items.find((i) => i.key === value) ?? items[0];

  return (
    <div>
      <div
        role="tablist"
        aria-label={ariaLabel}
        className="mb-5 flex flex-wrap gap-5 border-b border-line"
      >
        {items.map((item, idx) => {
          const isSelected = item.key === activeTab?.key;
          return (
            <button
              key={item.key}
              ref={(el) => {
                btnRefs.current[idx] = el;
              }}
              id={`${baseId}-tab-${item.key}`}
              role="tab"
              type="button"
              disabled={item.disabled}
              tabIndex={isSelected ? 0 : -1}
              aria-selected={isSelected}
              aria-controls={item.content ? `${baseId}-panel-${item.key}` : undefined}
              onClick={() => onChange(item.key)}
              onKeyDown={(e) => handleKeyDown(e, item.key)}
              className={cn(
                '-mb-px border-b-2 pb-2.5 text-xs font-semibold transition-colors disabled:opacity-45',
                isSelected
                  ? 'border-teal text-teal'
                  : 'border-transparent text-muted hover:text-ink',
              )}
            >
              {item.label}
            </button>
          );
        })}
      </div>
      {activeTab?.content ? (
        <div
          id={`${baseId}-panel-${activeTab.key}`}
          role="tabpanel"
          aria-labelledby={`${baseId}-tab-${activeTab.key}`}
        >
          {activeTab.content}
        </div>
      ) : null}
    </div>
  );
}

export interface PaginationProps {
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
}

export function Pagination({ page, totalPages, onPageChange }: PaginationProps) {
  const { t } = useTranslation();
  if (totalPages <= 1) return null;

  return (
    <nav
      aria-label="Pagination"
      className="mt-5 flex items-center justify-between gap-3 text-xs text-muted"
    >
      <span>{t('common.pageOf', { page, totalPages })}</span>
      <div className="flex items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          icon="chevronLeft"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          {t('common.previousPage')}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          iconRight="chevronRight"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          {t('common.nextPage')}
        </Button>
      </div>
    </nav>
  );
}

export interface TableColumn<T> {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  sortValue?: (row: T) => string | number;
  align?: 'left' | 'right';
}

export interface TableProps<T> {
  columns: TableColumn<T>[];
  rows: T[];
  rowKey: (row: T, index: number) => string;
  caption?: string;
  emptyTitle?: string;
  pageSize?: number;
}

export function Table<T>({
  columns,
  rows,
  rowKey,
  caption,
  emptyTitle,
  pageSize = 10,
}: TableProps<T>) {
  const { t } = useTranslation();
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);

  const sortedRows = useMemo(() => {
    if (!sortKey) return rows;
    const col = columns.find((c) => c.key === sortKey);
    if (!col?.sortValue) return rows;
    const getter = col.sortValue;
    return [...rows].sort((a, b) => {
      const va = getter(a);
      const vb = getter(b);
      if (va === vb) return 0;
      const cmp = va < vb ? -1 : 1;
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [columns, rows, sortDir, sortKey]);

  const totalPages = Math.max(1, Math.ceil(sortedRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedRows = sortedRows.slice((safePage - 1) * pageSize, safePage * pageSize);

  const toggleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
    setPage(1);
  };

  return (
    <div>
      <div className="overflow-x-auto rounded-md border border-line bg-surface">
        <table className="w-full border-collapse text-left text-xs">
          {caption ? <caption className="sr-only">{caption}</caption> : null}
          <thead>
            <tr className="bg-surface-alt text-[11px] font-semibold text-muted">
              {columns.map((col) => {
                const isSorted = sortKey === col.key;
                const ariaSort = !col.sortValue
                  ? undefined
                  : isSorted
                    ? sortDir === 'asc'
                      ? 'ascending'
                      : 'descending'
                    : 'none';
                return (
                  <th
                    key={col.key}
                    scope="col"
                    aria-sort={ariaSort}
                    className={cn(
                      'px-3.5 py-3 whitespace-nowrap',
                      col.align === 'right' && 'text-right',
                    )}
                  >
                    {col.sortValue ? (
                      <button
                        type="button"
                        onClick={() => toggleSort(col.key)}
                        className="inline-flex items-center gap-1 font-semibold hover:text-teal"
                      >
                        <span>{col.header}</span>
                        <Icon
                          name={isSorted && sortDir === 'desc' ? 'chevronUp' : 'chevronDown'}
                          size={13}
                        />
                      </button>
                    ) : (
                      col.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {pagedRows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-4 py-8 text-center text-muted">
                  {emptyTitle ?? t('common.noResults')}
                </td>
              </tr>
            ) : (
              pagedRows.map((row, idx) => (
                <tr
                  key={rowKey(row, idx)}
                  className="border-t border-line/80 hover:bg-surface-alt/40"
                >
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={cn(
                        'px-3.5 py-3 align-middle text-ink',
                        col.align === 'right' && 'text-right',
                      )}
                    >
                      {col.render(row)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <Pagination page={safePage} totalPages={totalPages} onPageChange={setPage} />
    </div>
  );
}

export interface FileUploadProps {
  label: string;
  accept?: string;
  maxSizeBytes?: number;
  capture?: 'user' | 'environment';
  progress?: number | null;
  disabled?: boolean;
  onSelectFile: (file: File) => void;
}

export function FileUpload({
  label,
  accept = 'image/jpeg,image/png,image/webp,application/pdf',
  maxSizeBytes = 150 * 1024 * 1024,
  capture,
  progress = null,
  disabled = false,
  onSelectFile,
}: FileUploadProps) {
  const inputId = useId();
  const [dragging, setDragging] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleFile = (file: File | undefined) => {
    if (!file) return;
    setError(null);
    const allowed = accept.split(',').map((s) => s.trim());
    if (allowed.length > 0 && !allowed.includes(file.type)) {
      setError(`MIME (${file.type || 'unknown'})`);
      return;
    }
    const limit = Math.min(maxSizeBytes, uploadLimitBytes(file.type));
    if (file.size > limit) {
      setError(`> ${Math.round(limit / (1024 * 1024))}MB`);
      return;
    }
    setFileName(file.name);
    if (file.type.startsWith('image/') && typeof URL.createObjectURL === 'function') {
      const url = URL.createObjectURL(file);
      setPreviewUrl((prev) => {
        if (prev && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(prev);
        return url;
      });
    } else {
      setPreviewUrl(null);
    }
    onSelectFile(file);
  };

  const onDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setDragging(false);
    if (disabled) return;
    handleFile(e.dataTransfer.files?.[0]);
  };

  const onChange = (e: ChangeEvent<HTMLInputElement>) => {
    handleFile(e.target.files?.[0]);
    e.target.value = '';
  };

  return (
    <div className="space-y-2">
      <label
        htmlFor={inputId}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cn(
          'flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-4 text-center transition',
          dragging ? 'border-teal bg-mint/60' : 'border-line bg-surface hover:border-teal/70',
          disabled && 'cursor-not-allowed opacity-55',
        )}
      >
        <Icon name={capture ? 'camera' : 'upload'} size={24} className="text-teal" />
        <span className="text-xs font-semibold text-ink">{label}</span>
        {fileName ? <span className="text-[11px] text-muted">{fileName}</span> : null}
        <input
          id={inputId}
          type="file"
          accept={accept}
          capture={capture}
          disabled={disabled}
          onChange={onChange}
          className="sr-only"
        />
      </label>
      {previewUrl ? (
        <img
          src={previewUrl}
          alt={fileName ?? label}
          className="h-28 w-auto rounded-md border border-line object-contain"
        />
      ) : null}
      {typeof progress === 'number' ? <Progress value={progress} label={label} /> : null}
      {error ? (
        <div role="alert" className="text-xs font-medium text-danger">
          {error}
        </div>
      ) : null}
    </div>
  );
}

export interface GalleryImage {
  src: string;
  alt: string;
}

export function ImageGallery({ images }: { images: GalleryImage[] }) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  if (images.length === 0) return null;
  const current = activeIndex !== null ? images[activeIndex] : null;

  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {images.map((img, idx) => (
          <button
            key={`${img.src}-${idx}`}
            type="button"
            onClick={() => setActiveIndex(idx)}
            className="overflow-hidden rounded-md border border-line bg-surface-alt hover:border-teal"
          >
            <img
              src={img.src}
              alt={img.alt}
              loading="lazy"
              className="aspect-video w-full object-cover"
            />
          </button>
        ))}
      </div>
      <Modal
        open={current !== null}
        onClose={() => setActiveIndex(null)}
        title={current?.alt ?? ''}
        maxWidthClass="max-w-3xl"
      >
        {current ? (
          <div className="space-y-3">
            <img
              src={current.src}
              alt={current.alt}
              className="max-h-[65vh] w-full rounded-md object-contain"
            />
          </div>
        ) : null}
      </Modal>
    </>
  );
}

export interface ChartDatum {
  label: string;
  value: number;
}

export function Chart({
  title,
  data,
  kind = 'bar',
}: {
  title: string;
  data: ChartDatum[];
  kind?: 'bar' | 'line';
}) {
  const maxVal = Math.max(1, ...data.map((d) => d.value));
  const width = 420;
  const height = 160;
  const pad = 20;

  return (
    <figure className="space-y-2">
      <figcaption className="text-xs font-semibold text-ink">{title}</figcaption>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={title}
        className="h-44 w-full rounded-md border border-line bg-surface p-2"
      >
        <title>{title}</title>
        {kind === 'bar'
          ? data.map((d, i) => {
              const slot = (width - pad * 2) / Math.max(1, data.length);
              const barW = Math.max(12, slot * 0.62);
              const barH = ((height - pad * 2) * d.value) / maxVal;
              const x = pad + i * slot + (slot - barW) / 2;
              const y = height - pad - barH;
              return (
                <g key={d.label}>
                  <rect
                    x={x}
                    y={y}
                    width={barW}
                    height={Math.max(2, barH)}
                    rx={4}
                    fill="var(--color-teal)"
                  />
                  <text
                    x={x + barW / 2}
                    y={height - 5}
                    textAnchor="middle"
                    fontSize="10"
                    fill="var(--color-muted)"
                  >
                    {d.label}
                  </text>
                </g>
              );
            })
          : (() => {
              const stepX =
                data.length > 1 ? (width - pad * 2) / (data.length - 1) : width - pad * 2;
              const pts = data
                .map((d, i) => {
                  const x = pad + i * stepX;
                  const y = height - pad - ((height - pad * 2) * d.value) / maxVal;
                  return `${x},${y}`;
                })
                .join(' ');
              return (
                <polyline fill="none" stroke="var(--color-teal)" strokeWidth={2.5} points={pts} />
              );
            })()}
      </svg>
      <ul className="sr-only">
        {data.map((d) => (
          <li key={d.label}>
            {d.label}: {d.value}
          </li>
        ))}
      </ul>
    </figure>
  );
}

/**
 * CLAUDE.md — Every screen supports loading (skeleton), error (with requestId + retry),
 * no-permission (403), and empty states consistently.
 */
export function AsyncStateView({
  isLoading,
  error,
  isEmpty = false,
  emptyTitle,
  onRetry,
  loadingFallback,
  children,
}: {
  isLoading: boolean;
  error?: unknown;
  isEmpty?: boolean;
  emptyTitle?: string;
  onRetry?: () => void;
  /** Optional skeleton matching the final layout (defaults to PageSkeleton). */
  loadingFallback?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();

  if (isLoading) {
    return loadingFallback ? <>{loadingFallback}</> : <PageSkeleton />;
  }

  if (error) {
    const apiErr = error instanceof ApiClientError ? error : null;
    if (apiErr?.status === 403) {
      return (
        <Notice variant="warning" title={t('errors.forbiddenTitle')}>
          {t('errors.forbiddenBody')}
        </Notice>
      );
    }
    return (
      <Notice variant="danger" title={apiErr?.message ?? t('errors.unexpectedError')}>
        <div className="space-y-2">
          {apiErr?.requestId ? (
            <div className="font-mono text-[11px]">
              {t('common.requestId')}: {apiErr.requestId}
            </div>
          ) : null}
          {onRetry ? (
            <Button variant="secondary" size="sm" icon="refresh" onClick={onRetry}>
              {t('common.retry')}
            </Button>
          ) : null}
        </div>
      </Notice>
    );
  }

  if (isEmpty) {
    return <EmptyState title={emptyTitle ?? t('common.noResults')} />;
  }

  return <>{children}</>;
}
