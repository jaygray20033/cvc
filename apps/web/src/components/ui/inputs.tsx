import { Currency } from '@cvc/shared';
import {
  forwardRef,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';

import { Icon } from '@/components/icons/Icon';
import type { IconName } from '@/components/icons/icon-paths';
import { cn } from '@/lib/cn';
import { formatMoney } from '@/lib/format';

export interface FormFieldProps {
  id?: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  required?: boolean;
  fullWidth?: boolean;
  children: (controlProps: {
    id: string;
    'aria-invalid'?: boolean;
    'aria-describedby'?: string;
  }) => ReactNode;
  className?: string;
}

export function FormField({
  id,
  label,
  hint,
  error,
  required,
  fullWidth,
  children,
  className,
}: FormFieldProps) {
  const autoId = useId();
  const fieldId = id ?? `field-${autoId}`;
  const hintId = hint ? `${fieldId}-hint` : undefined;
  const errorId = error ? `${fieldId}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;

  return (
    <div className={cn('flex flex-col gap-1.5 min-w-0', fullWidth && 'col-span-full', className)}>
      <label htmlFor={fieldId} className="text-xs font-semibold text-ink">
        {label}
        {required ? <span className="ml-1 text-danger">*</span> : null}
      </label>
      {children({
        id: fieldId,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': describedBy,
      })}
      {hint ? (
        <span id={hintId} className="text-[11px] text-muted">
          {hint}
        </span>
      ) : null}
      {error ? (
        <span id={errorId} role="alert" className="text-xs font-medium text-danger">
          {error}
        </span>
      ) : null}
    </div>
  );
}

const INPUT_BASE =
  'w-full rounded-sm border border-line bg-surface px-3 py-2.5 text-sm text-ink placeholder:text-muted/70 transition focus:border-teal aria-[invalid=true]:border-danger disabled:opacity-60 disabled:cursor-not-allowed';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  icon?: IconName;
  passwordToggle?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { icon, passwordToggle = false, type = 'text', className, ...rest },
  ref,
) {
  const { t } = useTranslation();
  const [revealed, setRevealed] = useState(false);
  const actualType =
    passwordToggle && type === 'password' ? (revealed ? 'text' : 'password') : type;

  if (!icon && !passwordToggle) {
    return <input ref={ref} type={actualType} className={cn(INPUT_BASE, className)} {...rest} />;
  }

  return (
    <div className="relative flex items-center">
      {icon ? (
        <Icon name={icon} size={17} className="pointer-events-none absolute left-3 text-muted" />
      ) : null}
      <input
        ref={ref}
        type={actualType}
        className={cn(INPUT_BASE, icon && 'pl-9', passwordToggle && 'pr-10', className)}
        {...rest}
      />
      {passwordToggle && type === 'password' ? (
        <button
          type="button"
          onClick={() => setRevealed((v) => !v)}
          aria-label={revealed ? t('auth.hidePassword') : t('auth.showPassword')}
          className="absolute right-2.5 rounded p-1 text-muted hover:text-teal"
        >
          <Icon name={revealed ? 'eyeOff' : 'eye'} size={17} />
        </button>
      ) : null}
    </div>
  );
});

export const Textarea = forwardRef<
  HTMLTextAreaElement,
  TextareaHTMLAttributes<HTMLTextAreaElement>
>(function Textarea({ className, ...rest }, ref) {
  return (
    <textarea ref={ref} className={cn(INPUT_BASE, 'min-h-[88px] resize-y', className)} {...rest} />
  );
});

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  options: SelectOption[];
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { options, className, ...rest },
  ref,
) {
  return (
    <select ref={ref} className={cn(INPUT_BASE, className)} {...rest}>
      {options.map((opt) => (
        <option key={opt.value} value={opt.value} disabled={opt.disabled}>
          {opt.label}
        </option>
      ))}
    </select>
  );
});

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label: ReactNode;
}

export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox(
  { label, id, className, ...rest },
  ref,
) {
  const autoId = useId();
  const cid = id ?? `chk-${autoId}`;
  return (
    <label
      htmlFor={cid}
      className={cn('inline-flex cursor-pointer items-start gap-2.5 text-xs text-ink', className)}
    >
      <input
        ref={ref}
        id={cid}
        type="checkbox"
        className="mt-0.5 h-4 w-4 rounded border-line accent-[#0a7a70]"
        {...rest}
      />
      <span>{label}</span>
    </label>
  );
});

export interface RadioGroupProps {
  name: string;
  legend: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  inline?: boolean;
}

export function RadioGroup({
  name,
  legend,
  value,
  onChange,
  options,
  inline = true,
}: RadioGroupProps) {
  return (
    <fieldset className="border-0 p-0 m-0">
      <legend className="mb-2 text-xs font-semibold text-ink">{legend}</legend>
      <div className={cn('flex gap-4', inline ? 'flex-wrap items-center' : 'flex-col')}>
        {options.map((opt) => (
          <label
            key={opt.value}
            className="inline-flex cursor-pointer items-center gap-2 text-xs text-ink"
          >
            <input
              type="radio"
              name={name}
              value={opt.value}
              checked={value === opt.value}
              disabled={opt.disabled}
              onChange={() => onChange(opt.value)}
              className="h-4 w-4 accent-[#0a7a70]"
            />
            <span>{opt.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
  id?: string;
}

export function Switch({ checked, onChange, label, disabled, id }: SwitchProps) {
  const autoId = useId();
  const sid = id ?? `sw-${autoId}`;
  return (
    <div className="inline-flex items-center gap-2.5">
      <button
        id={sid}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-transparent transition-colors disabled:opacity-50',
          checked ? 'bg-teal' : 'bg-line',
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            'inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform',
            checked ? 'translate-x-6' : 'translate-x-1',
          )}
        />
      </button>
      <label htmlFor={sid} className="cursor-pointer text-xs font-medium text-ink">
        {label}
      </label>
    </div>
  );
}

export interface NumberInputProps {
  id?: string;
  value: string;
  onChange: (rawNumeric: string) => void;
  currency?: Currency | 'VND' | 'CNY';
  placeholder?: string;
  disabled?: boolean;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
}

/**
 * F3 + CLAUDE.md — Exact string-based money input for VND (integer) or CNY (<=2 decimals).
 * Displays a live locale-formatted preview without converting through float arithmetic.
 */
export function NumberInput({
  id,
  value,
  onChange,
  currency = Currency.VND,
  placeholder,
  disabled,
  ...ariaProps
}: NumberInputProps) {
  const { i18n } = useTranslation();
  const isCny = String(currency) === 'CNY';

  const handleChange = (raw: string) => {
    const stripped = isCny ? raw.replace(/[^0-9.]/g, '') : raw.replace(/[^0-9]/g, '');
    if (isCny) {
      const [whole = '', ...rest] = stripped.split('.');
      const next = rest.length > 0 ? `${whole}.${rest.join('').slice(0, 2)}` : whole;
      onChange(next);
    } else {
      onChange(stripped.replace(/^0+(?=\d)/, ''));
    }
  };

  let preview = '';
  if (value && /^\d+(\.\d+)?$/.test(value)) {
    try {
      preview = formatMoney(value, currency, i18n.language);
    } catch {
      preview = '';
    }
  }

  return (
    <div className="space-y-1">
      <div className="relative flex items-center">
        <input
          id={id}
          type="text"
          inputMode={isCny ? 'decimal' : 'numeric'}
          value={value}
          disabled={disabled}
          placeholder={placeholder ?? (isCny ? '0.00' : '0')}
          onChange={(e) => handleChange(e.target.value)}
          className={cn(INPUT_BASE, 'pr-14 font-mono')}
          {...ariaProps}
        />
        <span className="pointer-events-none absolute right-3 text-xs font-bold text-muted">
          {isCny ? 'CNY' : 'VND'}
        </span>
      </div>
      {preview ? <div className="text-[11px] font-medium text-teal">{preview}</div> : null}
    </div>
  );
}

export const DatePicker = forwardRef<
  HTMLInputElement,
  Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>
>(function DatePicker({ className, ...rest }, ref) {
  return <input ref={ref} type="date" className={cn(INPUT_BASE, className)} {...rest} />;
});

export interface ComboboxProps {
  id?: string;
  label?: string;
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}

export function Combobox({ id, label, options, value, onChange, placeholder }: ComboboxProps) {
  const { t } = useTranslation();
  const autoId = useId();
  const inputId = id ?? `cb-${autoId}`;
  const listboxId = `${inputId}-listbox`;
  const selected = options.find((o) => o.value === value);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => o.label.toLowerCase().includes(q));
  }, [options, query]);

  const selectOption = (opt: SelectOption) => {
    if (opt.disabled) return;
    onChange(opt.value);
    setQuery('');
    setOpen(false);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActiveIndex((i) => Math.min(filtered.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter' && open && filtered[activeIndex]) {
      e.preventDefault();
      selectOption(filtered[activeIndex]);
    } else if (e.key === 'Escape') {
      setOpen(false);
      setQuery('');
    }
  };

  return (
    <div
      ref={containerRef}
      className="relative"
      onBlur={(e) => {
        if (!containerRef.current?.contains(e.relatedTarget as Node | null)) {
          setOpen(false);
          setQuery('');
        }
      }}
    >
      <input
        id={inputId}
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={listboxId}
        aria-autocomplete="list"
        aria-activedescendant={
          open && filtered[activeIndex] ? `${listboxId}-opt-${activeIndex}` : undefined
        }
        value={open ? query : (selected?.label ?? '')}
        placeholder={placeholder ?? t('common.search')}
        onFocus={() => {
          setOpen(true);
          setActiveIndex(0);
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setActiveIndex(0);
        }}
        onKeyDown={handleKeyDown}
        className={cn(INPUT_BASE, 'pr-8')}
      />
      <Icon
        name="chevronDown"
        size={16}
        className="pointer-events-none absolute right-3 top-3 text-muted"
      />
      {open ? (
        <ul
          id={listboxId}
          role="listbox"
          className="absolute z-40 mt-1 max-h-56 w-full overflow-auto rounded-md border border-line bg-surface py-1 shadow-elevated"
        >
          {filtered.length === 0 ? (
            <li className="px-3 py-2 text-xs text-muted">{t('common.noResults')}</li>
          ) : (
            filtered.map((opt, idx) => (
              <li
                key={opt.value}
                id={`${listboxId}-opt-${idx}`}
                role="option"
                aria-selected={opt.value === value}
                onMouseDown={(e) => {
                  e.preventDefault();
                  selectOption(opt);
                }}
                className={cn(
                  'cursor-pointer px-3 py-2 text-xs',
                  idx === activeIndex && 'bg-mint text-teal',
                  opt.value === value && 'font-bold text-teal',
                  opt.disabled && 'cursor-not-allowed opacity-45',
                )}
              >
                {opt.label}
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}
