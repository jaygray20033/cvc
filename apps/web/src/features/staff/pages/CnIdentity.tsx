import { normalizeCnCode as norm, validCnCode } from '@cvc/shared';
import { useQueries } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui';
import { useAuth } from '@/features/auth/AuthContext';

import {
  cnSourcingApi,
  type CnWarehouseSupplierOption as Supplier,
  type OptionDraftState as Card,
} from '../cn-sourcing-api';

const nameOf = (c: Card) => norm(c.existingSupplier?.legalNameZh ?? c.legalNameZh);
export function useIdentityChecks(cards: Card[]) {
  const { me, activeRole } = useAuth();
  const inputs = cards.map((c) => ({
    identityName: nameOf(c) || undefined,
    identityCode: validCnCode(c.unifiedSocialCreditCode)
      ? norm(c.unifiedSocialCreditCode)
      : undefined,
  }));
  // Editing one name must not mark every other supplier as pending.
  const signature = JSON.stringify(
    Object.fromEntries(cards.map((c, i) => [c.uid, JSON.stringify(inputs[i])])),
  );
  const [settled, setSettled] = useState<Record<string, string>>({});

  useEffect(() => {
    const timer = setTimeout(() => setSettled(JSON.parse(signature)), 250);
    return () => clearTimeout(timer);
  }, [signature]);
  const queries = useQueries({
    queries: inputs.map((input, i) => ({
      queryKey: ['staff', 'cn-sourcing', 'identity', me?.id, activeRole, cards[i].uid, input],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        cnSourcingApi.searchSuppliers(input, signal),
      enabled:
        settled[cards[i].uid] === JSON.stringify(input) &&
        !!(input.identityName || input.identityCode),
      retry: false,
      gcTime: 0,
    })),
  });
  return cards.map((c, i) => {
    const q = queries[i];
    const { identityCode: code, identityName: name } = inputs[i];
    const pending =
      !!(name || code) && (settled[c.uid] !== JSON.stringify(inputs[i]) || q.isPending);
    const others = (q.data?.items ?? []).filter((s) => s.id !== c.existingSupplier?.id);
    const matches = others.filter((s) => code && norm(s.unifiedSocialCreditCode ?? '') === code);
    const warning =
      !!name &&
      (others.some((s) => norm(s.legalNameZh) === name) ||
        cards.some((v, j) => i !== j && nameOf(v) === name));
    const prior = cards.slice(0, i).filter((v) => code && norm(v.unifiedSocialCreditCode) === code);
    const parent = prior[0];
    const linked =
      parent &&
      (c.existingSupplier
        ? parent.existingSupplier?.id === c.existingSupplier.id
        : !parent.existingSupplier && c.linkedUid === parent.uid && nameOf(parent) === name);
    const duplicate = !!parent && !linked;
    const stale = !!c.linkedUid && !linked;
    const model = prior.some(
      (v) => !norm(v.model) || !norm(c.model) || norm(c.model) === norm(v.model),
    );
    return {
      warning,
      pending,
      error: q.isError,
      retry: q.refetch,
      matches,
      duplicate,
      parent,
      stale,
      model,
      blocked: pending || q.isError || !!matches.length || duplicate || stale || model,
    };
  });
}
export function CnIdentity({
  check,
  disabled,
  card,
  link,
  unlink,
}: {
  check: ReturnType<typeof useIdentityChecks>[number];
  disabled: boolean;
  card: Card;
  link: (s?: Supplier, parent?: Card) => void;
  unlink: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div aria-live="polite" className="space-y-1 text-sm text-muted">
      {validCnCode(card.unifiedSocialCreditCode) && <p>{t('cnIdentity.format')}</p>}
      {check.pending && <p>{t('cnIdentity.pending')}</p>}
      {check.error && (
        <Button type="button" onClick={() => void check.retry()}>
          {t('cnIdentity.retry')}
        </Button>
      )}
      {check.warning && <p className="text-amber-700">{t('cnIdentity.name')}</p>}
      {!!check.matches.length && (
        <div data-testid="identity-collision" className="text-red-700">
          {t('cnIdentity.duplicate')}
          {check.matches.map((s) => (
            <div key={s.id}>
              {s.legalNameZh} · {s.unifiedSocialCreditCode}{' '}
              <Button type="button" disabled={disabled} onClick={() => link(s)}>
                {t('cnIdentity.link')}
              </Button>
            </div>
          ))}
        </div>
      )}
      {check.duplicate && !check.matches.length && (
        <div>
          {t('cnIdentity.duplicate')}{' '}
          {check.parent.existingSupplier?.legalNameZh ?? check.parent.legalNameZh}
          <Button
            type="button"
            disabled={disabled}
            onClick={() => link(check.parent.existingSupplier, check.parent)}
          >
            {t('cnIdentity.link')}
          </Button>
        </div>
      )}
      {card.linkedUid && (
        <Button type="button" disabled={disabled} onClick={unlink}>
          {t(check.stale ? 'cnIdentity.stale' : 'cnIdentity.unlink')}
        </Button>
      )}
      {check.model && <p className="text-red-700">{t('cnIdentity.model')}</p>}
    </div>
  );
}
