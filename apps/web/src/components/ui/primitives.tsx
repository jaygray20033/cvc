import { type ButtonHTMLAttributes, forwardRef, type HTMLAttributes, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { Icon } from '@/components/icons/Icon';
import type { IconName } from '@/components/icons/icon-paths';
import { cn } from '@/lib/cn';

export type ButtonVariant =
  'primary' | 'secondary' | 'navy' | 'ghost' | 'soft' | 'danger' | 'light';
export type ButtonSize = 'sm' | 'md' | 'lg';

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-teal text-white border-transparent hover:bg-teal-hover',
  secondary: 'bg-surface text-ink border-line hover:border-teal hover:text-teal',
  navy: 'bg-navy text-white border-transparent hover:bg-navy-soft',
  ghost: 'bg-transparent text-teal border-transparent hover:bg-mint',
  soft: 'bg-mint text-teal border-transparent hover:bg-mint-strong',
  danger: 'bg-danger-bg text-danger border-danger-border hover:opacity-90',
  light: 'bg-white text-[#0b1b3d] border-line hover:bg-slate-50',
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: 'px-3 py-1.5 text-xs rounded-sm gap-1.5',
  md: 'px-4 py-2.5 text-[13px] rounded-md gap-2',
  lg: 'px-5 py-3 text-sm rounded-md gap-2.5',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: IconName;
  iconRight?: IconName;
  fullWidth?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'primary',
    size = 'md',
    loading = false,
    icon,
    iconRight,
    fullWidth = false,
    disabled,
    className,
    children,
    type = 'button',
    ...rest
  },
  ref,
) {
  const isDisabled = Boolean(disabled || loading);
  return (
    <button
      ref={ref}
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={cn(
        'inline-flex items-center justify-center border font-semibold transition duration-150 select-none',
        'disabled:opacity-50 disabled:cursor-not-allowed',
        BUTTON_VARIANTS[variant],
        BUTTON_SIZES[size],
        fullWidth && 'w-full',
        className,
      )}
      {...rest}
    >
      {loading ? (
        <span
          aria-hidden="true"
          className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
        />
      ) : icon ? (
        <Icon name={icon} size={size === 'sm' ? 15 : 18} />
      ) : null}
      <span>{children}</span>
      {!loading && iconRight ? <Icon name={iconRight} size={size === 'sm' ? 15 : 18} /> : null}
    </button>
  );
});

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: IconName;
  'aria-label': string;
  size?: 'sm' | 'md';
  variant?: 'secondary' | 'ghost' | 'danger';
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon, size = 'md', variant = 'secondary', className, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(
        'inline-flex items-center justify-center rounded-md border transition duration-150 disabled:opacity-50 disabled:cursor-not-allowed',
        size === 'sm' ? 'h-8 w-8' : 'h-9 w-9',
        variant === 'secondary' &&
          'bg-surface border-line text-muted hover:text-teal hover:border-teal',
        variant === 'ghost' && 'bg-transparent border-transparent text-muted hover:text-teal',
        variant === 'danger' && 'bg-danger-bg border-danger-border text-danger',
        className,
      )}
      {...rest}
    >
      <Icon name={icon} size={size === 'sm' ? 16 : 18} />
    </button>
  );
});

export type BadgeTone = 'teal' | 'orange' | 'blue' | 'gray' | 'red';

const BADGE_TONES: Record<BadgeTone, string> = {
  teal: 'bg-mint text-teal border-mint-strong',
  orange: 'bg-warning-bg text-warning border-warning-border',
  blue: 'bg-info-bg text-info border-info-border',
  gray: 'bg-surface-alt text-muted border-line',
  red: 'bg-danger-bg text-danger border-danger-border',
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
}

export function Badge({ tone = 'teal', className, children, ...rest }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-sm border px-2 py-0.5 text-[11px] font-bold tracking-wide whitespace-nowrap',
        BADGE_TONES[tone],
        className,
      )}
      {...rest}
    >
      {children}
    </span>
  );
}

const STATUS_TONE_MAP: Record<string, BadgeTone> = {
  APPROVED: 'teal',
  ACTIVE: 'teal',
  COMPLETED: 'teal',
  SIGNED: 'teal',
  VERIFIED: 'teal',
  PENDING: 'orange',
  PENDING_SIGN: 'orange',
  PENDING_SIGNATURE: 'orange',
  PENDING_PAYMENT: 'orange',
  PROOF_SUBMITTED: 'orange',
  NEED_MORE: 'orange',
  SYNCING: 'blue',
  IN_TRANSIT: 'blue',
  PROCESSING: 'blue',
  REJECTED: 'red',
  FAILED: 'red',
  CANCELLED: 'gray',
  EXPIRED: 'gray',
};

export function StatusBadge({ status, label }: { status?: string | null; label?: string }) {
  const safeStatus = status ?? 'UNKNOWN';
  const tone = STATUS_TONE_MAP[safeStatus.toUpperCase()] ?? 'gray';
  return <Badge tone={tone}>{label ?? safeStatus}</Badge>;
}

export function Card({ className, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('rounded-lg border border-line bg-surface p-5 shadow-card min-w-0', className)}
      {...rest}
    >
      {children}
    </div>
  );
}

export function CardHeader({
  title,
  subtitle,
  actions,
  className,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('mb-4 flex flex-wrap items-start justify-between gap-3', className)}>
      <div>
        <h3 className="text-base font-bold text-ink">{title}</h3>
        {subtitle ? <p className="mt-1 text-xs text-muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export interface MetricProps {
  label: string;
  value: ReactNode;
  hint?: string;
  icon?: IconName;
  className?: string;
}

export function Metric({ label, value, hint, icon = 'box', className }: MetricProps) {
  return (
    <div
      className={cn('relative rounded-lg border border-line bg-surface p-4 shadow-card', className)}
    >
      <Icon name={icon} size={18} className="absolute right-4 top-4 text-teal opacity-80" />
      <div className="pr-6 text-xs font-medium text-muted">{label}</div>
      <div className="mt-2 font-heading text-2xl font-bold tracking-tight text-ink">{value}</div>
      {hint ? <div className="mt-1 text-[11px] text-muted">{hint}</div> : null}
    </div>
  );
}

export interface NoticeProps {
  variant?: 'info' | 'warning' | 'danger';
  title?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function Notice({ variant = 'info', title, children, className }: NoticeProps) {
  const iconName: IconName =
    variant === 'danger' ? 'alert' : variant === 'warning' ? 'alert' : 'info';
  return (
    <div
      role={variant === 'danger' ? 'alert' : 'note'}
      className={cn(
        'flex items-start gap-3 rounded-md border p-3.5 text-xs leading-relaxed',
        variant === 'info' && 'bg-mint/70 border-mint-strong text-ink',
        variant === 'warning' && 'bg-warning-bg border-warning-border text-warning',
        variant === 'danger' && 'bg-danger-bg border-danger-border text-danger',
        className,
      )}
    >
      <Icon name={iconName} size={18} className="mt-0.5" />
      <div className="min-w-0 flex-1">
        {title ? <div className="mb-0.5 font-bold">{title}</div> : null}
        <div>{children}</div>
      </div>
    </div>
  );
}

export interface EmptyStateProps {
  title: string;
  description?: string;
  icon?: IconName;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({
  title,
  description,
  icon = 'box',
  action,
  className,
}: EmptyStateProps) {
  const { t } = useTranslation();
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center rounded-lg border border-dashed border-line bg-surface px-6 py-10 text-center',
        className,
      )}
    >
      <Icon name={icon} size={32} className="mb-3 text-teal opacity-80" />
      <h3 className="text-base font-bold text-ink">{title}</h3>
      <p className="mt-1.5 max-w-md text-xs text-muted">{description ?? t('common.emptyHint')}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn('animate-pulse rounded-md bg-line/70', className ?? 'h-5 w-full')}
    />
  );
}

export function PageSkeleton() {
  const { t } = useTranslation();
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="space-y-4 p-4">
      <span className="sr-only">{t('common.loading')}</span>
      <Skeleton className="h-8 w-64" />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Skeleton className="h-24" />
        <Skeleton className="h-24" />
        <Skeleton className="h-24" />
      </div>
      <Skeleton className="h-56" />
    </div>
  );
}

export function Avatar({
  name,
  src,
  size = 'md',
}: {
  name: string;
  src?: string | null;
  size?: 'sm' | 'md' | 'lg';
}) {
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');
  const dim =
    size === 'sm' ? 'h-8 w-8 text-xs' : size === 'lg' ? 'h-12 w-12 text-base' : 'h-9 w-9 text-xs';
  if (src) {
    return <img src={src} alt={name} className={cn('rounded-full object-cover', dim)} />;
  }
  return (
    <span
      aria-label={name}
      className={cn(
        'inline-flex items-center justify-center rounded-full bg-mint font-bold text-teal select-none',
        dim,
      )}
    >
      {initials || 'U'}
    </span>
  );
}

export function Progress({
  value,
  max = 100,
  label,
  className,
}: {
  value: number;
  max?: number;
  label: string;
  className?: string;
}) {
  const safeMax = max > 0 ? max : 100;
  const pct = Math.max(0, Math.min(100, Math.round((value / safeMax) * 100)));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={safeMax}
      aria-valuenow={Math.min(safeMax, Math.max(0, value))}
      className={cn('h-2 w-full overflow-hidden rounded-full bg-surface-alt', className)}
    >
      <div
        className="h-full rounded-full bg-teal transition-all duration-200"
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

export interface StepItem {
  key: string;
  label: string;
  state: 'done' | 'current' | 'pending';
}

export function Stepper({ steps, ariaLabel }: { steps: StepItem[]; ariaLabel: string }) {
  return (
    <ol aria-label={ariaLabel} className="flex items-start gap-2 overflow-x-auto py-3">
      {steps.map((step, idx) => (
        <li
          key={step.key}
          aria-current={step.state === 'current' ? 'step' : undefined}
          className="relative min-w-[78px] flex-1"
        >
          <div className="flex items-center">
            <span
              className={cn(
                'flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold',
                step.state === 'done' && 'bg-mint text-teal',
                step.state === 'current' && 'bg-teal text-white ring-4 ring-mint',
                step.state === 'pending' && 'bg-surface-alt text-muted border border-line',
              )}
            >
              {step.state === 'done' ? '✓' : idx + 1}
            </span>
            {idx < steps.length - 1 ? (
              <span
                aria-hidden="true"
                className={cn('ml-2 h-[2px] flex-1', step.state === 'done' ? 'bg-teal' : 'bg-line')}
              />
            ) : null}
          </div>
          <span
            className={cn(
              'mt-2 block pr-2 text-[11px] leading-snug',
              step.state === 'current' ? 'font-bold text-ink' : 'text-muted',
            )}
          >
            {step.label}
          </span>
        </li>
      ))}
    </ol>
  );
}

export interface BreadcrumbItem {
  label: string;
  to?: string;
}

export function Breadcrumb({ items }: { items: BreadcrumbItem[] }) {
  const { t } = useTranslation();
  if (items.length === 0) return null;
  return (
    <nav aria-label={t('nav.breadcrumbAria')} className="mb-3">
      <ol className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
        {items.map((item, idx) => {
          const isLast = idx === items.length - 1;
          return (
            <li
              key={`${item.label}-${idx}`}
              className="inline-flex max-w-full items-center gap-1.5 [overflow-wrap:anywhere]"
            >
              {idx > 0 ? <Icon name="chevronRight" size={13} /> : null}
              {item.to && !isLast ? (
                <Link to={item.to} className="hover:text-teal hover:underline">
                  {item.label}
                </Link>
              ) : (
                <span
                  aria-current={isLast ? 'page' : undefined}
                  className={cn(isLast && 'font-semibold text-ink')}
                >
                  {item.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
