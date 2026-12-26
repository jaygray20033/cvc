import { normalizeCnCode, validCnCode } from '@cvc/shared';
import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

export function identityConflict(): never {
  throw new ConflictException({
    code: 'CN_SUPPLIER_IDENTITY_CONFLICT',
    message:
      'Hãy liên kết đúng hồ sơ, kiểm tra mã và model của từng thẻ. / 请关联正确档案，核对各方案的信用代码和型号。',
  });
}

// Keep exact credit matches ahead of homonyms, independent of the directory page.
export async function identityMatches(tx: Prisma.TransactionClient, name = '', code = '') {
  const n = normalizeCnCode(name);
  const c = validCnCode(code) ? normalizeCnCode(code) : '';
  if (!n && !c) return [];
  return tx.$queryRaw<
    { id: string; unifiedSocialCreditCode: string | null; legalNameZh: string }[]
  >`
 SELECT id,unifiedSocialCreditCode,legalNameZh FROM warehouse_suppliers
 WHERE (${c}<>'' AND REGEXP_REPLACE(unifiedSocialCreditCode,'[[:space:]]','')=${c})
 OR (${n}<>'' AND REGEXP_REPLACE(legalNameZh,'[[:space:]]','')=${n})
 ORDER BY (REGEXP_REPLACE(unifiedSocialCreditCode,'[[:space:]]','')=${c}) DESC, id LIMIT 25`;
}

export async function draftConflicts(
  tx: Prisma.TransactionClient,
  cards: {
    uid: string;
    legalNameZh: string;
    unifiedSocialCreditCode: string;
    supplierId?: string;
    linkedUid?: string;
    model: string;
  }[],
) {
  return Promise.all(
    cards.map(async (card, index) => {
      const code = normalizeCnCode(card.unifiedSocialCreditCode);
      const matches = await identityMatches(tx, card.legalNameZh, code);
      const prior = cards.slice(0, index);
      const same = prior.filter(
        (c) => validCnCode(code) && normalizeCnCode(c.unifiedSocialCreditCode) === code,
      );
      const name = normalizeCnCode(card.legalNameZh);
      const linked =
        same[0] &&
        (card.supplierId
          ? card.supplierId === same[0].supplierId
          : !!card.linkedUid &&
            !same[0].supplierId &&
            card.linkedUid === same[0].uid &&
            name === normalizeCnCode(same[0].legalNameZh));
      const duplicate =
        (!!card.linkedUid && !linked) ||
        (same.length > 0 &&
          (!linked ||
            !card.model.trim() ||
            same.some(
              (c) => !c.model.trim() || normalizeCnCode(c.model) === normalizeCnCode(card.model),
            )));
      return {
        uid: card.uid,
        duplicate,
        warehouse: matches.some(
          (s) =>
            s.id !== card.supplierId &&
            validCnCode(code) &&
            normalizeCnCode(s.unifiedSocialCreditCode ?? '') === code,
        ),
        nameWarning:
          !!name &&
          (matches.some(
            (s) => s.id !== card.supplierId && normalizeCnCode(s.legalNameZh) === name,
          ) ||
            prior.some((c) => normalizeCnCode(c.legalNameZh) === name)),
      };
    }),
  );
}
