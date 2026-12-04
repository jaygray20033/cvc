import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { cn } from '@/lib/cn';

export function Logo({ to = '/', className }: { to?: string; className?: string }) {
  const { t } = useTranslation();
  return (
    <Link to={to} className={cn('inline-flex items-center gap-2.5 whitespace-nowrap', className)}>
      <span className="font-heading text-2xl font-black tracking-tighter text-teal">
        {t('brand.name')}
        <span aria-hidden="true" className="ml-0.5 text-xs font-bold tracking-normal opacity-75">
          ↗
        </span>
      </span>
      <span className="hidden border-l border-line pl-2.5 text-[10px] font-bold leading-tight tracking-wider text-ink sm:inline-block">
        {t('brand.taglineTop')}
        <br />
        {t('brand.taglineBottom')}
      </span>
    </Link>
  );
}
