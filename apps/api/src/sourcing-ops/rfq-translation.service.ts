import { createHash } from 'node:crypto';

import { type NormalizedBilingualSpec } from '@cvc/shared';
import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { ProviderUnavailable, translateRemote } from '../catalog/catalog-remote';
import { isCatalogTextSafe } from '../catalog/catalog-text';
import { catalogRoutes } from '../catalog/catalog-translation-routes';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { proposalText } from './sourcing-data-access';

const glossary = new Map(
  Object.entries({
    'công suất': '功率',
    'nhiệt độ màu': '色温',
    'chất liệu vỏ': '外壳材质',
    'thời gian bảo hành': '保修期',
    'nhựa bọc nhôm': '塑包铝',
    'đèn bulb kín nước': '防水球泡灯',
    'đèn bulb led': 'LED 球泡灯',
    'kích thước': '尺寸',
    'chất liệu': '材质',
    'màu sắc': '颜色',
    'điện áp': '电压',
    'bảo hành': '保修期',
    'được in logo của cửa hàng lên': '可印店铺标志',
    trắng: '白色',
    đen: '黑色',
    nhôm: '铝',
    đỏ: '红色',
  }),
);
function local(text: string) {
  const bulb = /^đèn bulb led\s*(\d+\s*w)$/iu.exec(text);
  if (bulb) return 'LED 球泡灯 ' + bulb[1];
  if (
    !/\p{Script=Latin}/u.test(text) ||
    /^[A-Z0-9./%+\s×°_-]+$/u.test(text) ||
    /^\d+(?:[.,]\d+)?\s*(?:mm|cm|kg|ml|m|w|kw|k|v|hz|g)$/iu.test(text)
  )
    return text;
  return glossary.get(text.toLowerCase());
}
type Technical = {
  normalizedProductNameVi?: string | null;
  normalizedProductNameZh?: string | null;
  normalizedSpecs?: NormalizedBilingualSpec[];
  internalNotesForCn?: string | null;
};
type Contacts = {
  contactPhone?: string | null;
  contactEmail?: string | null;
  contactZalo?: string | null;
  companyName?: string | null;
  contactFullName?: string | null;
  contactName?: string | null;
};
function safe(text: string, contacts: Contacts) {
  const secrets = [
    contacts.contactPhone,
    contacts.contactEmail,
    contacts.contactZalo,
    contacts.companyName,
  ];
  // A short Vietnamese name such as "An" must not match inside "thời gian".
  const words = (v: string) =>
    ' ' +
    v
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\u200b-\u200d\ufeff]/gu, '')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim() +
    ' ';
  const field = words(text);
  if (
    [contacts.contactFullName, contacts.contactName].some(
      (n) => n?.trim() && field.includes(words(n)),
    )
  )
    return false;
  return (
    Boolean(proposalText(text, secrets)) &&
    isCatalogTextSafe(text) &&
    !/[<>@⟦⟧]|(?:zalo|wechat|weixin|https?:|www\.)/iu.test(text)
  );
}
export function checkTechnicalFields(data: Technical, contacts: Contacts) {
  const fields = [
    data.normalizedProductNameVi,
    data.normalizedProductNameZh,
    data.internalNotesForCn,
    ...(data.normalizedSpecs ?? []).flatMap((s) => [
      s.labelVi,
      s.labelZh,
      s.valueVi,
      s.valueZh,
      s.unit,
    ]),
  ];
  if (fields.some((field) => field?.trim() && !safe(field, contacts)))
    throw new UnprocessableEntityException({
      code: 'CN_NOTES_CONTAIN_CUSTOMER_PII',
      message: 'Kiểm tra và bỏ thông tin liên hệ hoặc nội dung riêng tư trước khi chuyển phiếu.',
    });
}
const marker = '\n中文 · ';
@Injectable()
export class RfqTranslationService {
  constructor(
    private readonly db: PrismaService,
    private readonly config: ConfigService,
    private readonly redis: RedisService,
  ) {}

  // Only approved technical fields cross this boundary. Never pass an RFQ, file, or contact object to an adapter.
  async suggest(requestId: string, data: Technical, includeRequirements = false) {
    const customer = await this.db.sourcingRequest.findUnique({
      where: { id: requestId },
      select: {
        contactPhone: true,
        contactEmail: true,
        contactZalo: true,
        companyName: true,
        contactName: true,
        contactFullName: true,
        additionalRequirements: true,
      },
    });
    if (!customer) throw new NotFoundException();
    const name = data.normalizedProductNameVi?.trim() ?? '';
    const specs = data.normalizedSpecs ?? [];
    const notes =
      data.internalNotesForCn?.trim() ||
      (includeRequirements ? customer.additionalRequirements?.trim() : '') ||
      '';
    const targets = new Set<string>();
    const translated = new Map<string, string>();
    let partial = false;
    const collect = (raw: string) => {
      const text = raw.trim();
      if (!text) return;
      if (!safe(text, customer)) {
        partial = true;
        return;
      }
      const known = local(text);
      if (known) translated.set(text, known);
      else targets.add(text);
    };
    if (!data.normalizedProductNameZh) collect(name);
    for (const s of specs) {
      if (!s.labelZh) collect(s.labelVi);
      if (!s.valueZh) collect(s.valueVi);
    }
    const useNotes = notes && !notes.includes(marker);
    if (useNotes) collect(notes);
    if (targets.size) {
      try {
        await this.batch([...targets], translated, customer);
      } catch {
        partial = true;
      }
    }
    function read(key: string, limit: number) {
      const val = translated.get(key.trim());
      if (!val || val.length > limit) {
        if (key.trim()) partial = true;
        return undefined;
      }
      return val;
    }
    const normalizedProductNameZh = data.normalizedProductNameZh || read(name, 200);
    const normalizedSpecs = specs.map((s) => ({
      ...s,
      labelZh: s.labelZh || read(s.labelVi, 200),
      valueZh: s.valueZh || read(s.valueVi, 1000),
    }));
    let internalNotesForCn = data.internalNotesForCn ?? null;
    if (useNotes) {
      const zh = read(notes, 4000);
      const both = zh === notes ? notes : notes + marker + zh;
      if (zh && both.length <= 4000) internalNotesForCn = both;
      else {
        // The next manual retry only submits the visible form, not the original RFQ.
        if (!internalNotesForCn && notes.length <= 4000 && safe(notes, customer))
          internalNotesForCn = notes;
        partial = true;
      }
    }
    return { normalizedProductNameZh, normalizedSpecs, internalNotesForCn, partial };
  }

  private async batch(items: string[], out: Map<string, string>, customer: Contacts) {
    // Preserve numeric values, model codes and field boundaries. Reject incomplete or reordered batches.
    const tokens: string[] = [];
    const mark = (v: string) => '⟦' + (tokens.push(v) - 1) + '⟧';
    const lines = items.map(
      (s) =>
        mark('') +
        ' ' +
        s
          .replace(/\s+/gu, ' ')
          .replace(
            /\b[A-Z]+[-\w]*\d[\w-]*|\d+(?:[.,:/-]\d+)*(?:\s?(?:mm|cm|kg|ml|kW|W|K|V|Hz|%))?|\b[A-Z]{2,}\b/gu,
            mark,
          ),
    );
    const text = lines.join('\n');
    if (text.length > 5000) return;
    const key = 'rfq:zh:' + createHash('sha256').update(JSON.stringify(items)).digest('hex');
    const cached = await this.redis.get(key);
    const restore = (result: string) => {
      // Some providers join adjacent lines. Only an empty token denotes a
      // field boundary. A protected number or model code stays in its row.
      const rows = result
        .trim()
        .replace(/\r\n/gu, '\n')
        .replace(/⟦(\d+)⟧/gu, (tag: string, id: string, offset: number, source: string) =>
          tokens[Number(id)] === '' && offset > 0 && source[offset - 1] !== '\n' ? '\n' + tag : tag,
        )
        .split('\n');
      if (rows.length !== lines.length) return false;
      const values = rows.map((row, i) => {
        if (!row.startsWith(lines[i]!.split(' ', 1)[0]!)) return '';
        const placeholders = (v: string) => v.match(/⟦\d+⟧/gu)?.join(',') ?? '';
        if (placeholders(row) !== placeholders(lines[i]!) || /\d/u.test(row.replace(/⟦\d+⟧/gu, '')))
          return '';
        const value = row.replace(/⟦(\d+)⟧/gu, (_, id: string) => tokens[Number(id)] ?? '').trim();
        return /\p{Script=Han}/u.test(value) && safe(value, customer) ? value : '';
      });
      if (values.some((v) => !v)) return false;
      items.forEach((item, i) => out.set(item, values[i]!));
      return true;
    };
    if (cached && restore(cached)) return;
    for (const route of catalogRoutes(this.config)) {
      if (route.provider === 'stub') continue;
      const cooldown = 'catalog:cooldown:' + route.provider;
      if (await this.redis.get(cooldown)) continue;
      if (
        !(await this.redis.reserveQuota(
          'catalog:chars:' + new Date().toISOString().slice(0, 10),
          Array.from(text).length,
          this.config.get<number>('catalogTranslate.dailyChars', 0),
          172800,
        ))
      )
        return;
      try {
        const result = await translateRemote(route, text, 'zh');
        if (restore(result)) {
          await this.redis.setWithTtl(key, result, 300000);
          return;
        }
      } catch (error) {
        if (error instanceof ProviderUnavailable && [401, 403, 429].includes(error.status))
          await this.redis.setWithTtl(cooldown, '1', 60000);
      }
    }
  }
}
