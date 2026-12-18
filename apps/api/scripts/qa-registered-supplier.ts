// J2.1. Only run in the isolated Docker stack in infra/docker-compose.j21.yml.
// Each run prepares a fresh pair of logins and leaves one invitation open for manual QA.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

import { CURRENT_STOREFRONT_TERMS_VERSION, CURRENT_TERMS_VERSION } from '@cvc/shared';
import { hash } from '@node-rs/argon2';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';

const site = 'http://127.0.0.1:5211';
const prisma = new PrismaClient();
const run = randomBytes(5).toString('hex');
const id = z.string().cuid();
const identified = z.object({ id });
const page = z.object({ items: identified.array() });

function account(label: string, role: 'buyer' | 'supplier') {
  return {
    email: `${label}-${run}@example.test`,
    password: randomBytes(18).toString('hex') + 'Aa!7',
    role,
  };
}

const vendor = account('supplier', 'supplier');
const other = account('other', 'supplier');
const buyer = account('buyer', 'buyer');

async function provision() {
  const now = new Date();
  const people = await Promise.all(
    [vendor, other, buyer].map(async (user) => ({
      ...user,
      passwordHash: await hash(user.password),
    })),
  );
  return prisma.$transaction(
    async (tx) => {
      const category = await tx.category.create({
        data: { name: 'Dệt may ' + run, slug: 'textile-' + run },
      });
      const product = await tx.product.create({
        data: {
          categoryId: category.id,
          name: 'Áo thun cotton ' + run,
          sku: 'J21-' + run,
          status: 'PUBLISHED',
          publishedAt: now,
          moq: 100,
          leadTimeDays: 14,
        },
      });
      const suppliers = [];
      for (const { email, role, passwordHash } of people) {
        const name =
          role === 'buyer'
            ? 'Khách nghiệm thu'
            : email === vendor.email
              ? 'Xưởng may An Bình'
              : 'Xưởng may đối chứng';
        const user = await tx.user.create({
          data: {
            email,
            passwordHash,
            status: 'ACTIVE',
            emailVerifiedAt: now,
            termsVersion: CURRENT_TERMS_VERSION,
            termsAcceptedAt: now,
            userRoles: { create: { role } },
            profile: { create: { displayName: name } },
          },
        });
        if (role === 'buyer') continue;
        const supplier = await tx.supplier.create({ data: { name, status: 'ACTIVE' } });
        const supplierId = supplier.id;
        await tx.supplierAccount.create({
          data: { userId: user.id, supplierId, isPrimary: true, status: 'ACTIVE' },
        });
        // Both carry the same product so category matching alone cannot pass the privacy check.
        await tx.supplierProduct.create({
          data: {
            supplierId,
            productId: product.id,
            costPrice: '12',
            currency: 'CNY',
            moq: 100,
            leadTimeDays: 14,
            listingStatus: 'APPROVED',
            approvedAt: now,
            storeVisible: true,
          },
        });
        suppliers.push(
          await tx.supplierStore.create({
            data: {
              supplierId,
              name,
              slug: email.split('@')[0]!,
              industrySummary: 'Dệt may',
              tagline: 'Áo thun cotton theo yêu cầu',
              status: 'APPROVED',
              approvedAt: now,
              publishedAt: now,
              termsVersion: CURRENT_STOREFRONT_TERMS_VERSION,
              termsAcceptedAt: now,
            },
          }),
        );
      }
      return { store: suppliers[0]!, product };
    },
    { timeout: 30000 },
  );
}

function client(token = '') {
  return async (
    path: string,
    body?: unknown,
    expected?: number,
    method = body ? 'POST' : 'GET',
  ): Promise<unknown> => {
    const response = await fetch('http://127.0.0.1:3000/api/v1' + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    assert(
      expected ? response.status === expected : response.ok,
      `${method} ${path} → ${response.status}`,
    );
    return response.json();
  };
}

async function login({ email, password, role }: typeof vendor) {
  const { accessToken } = z
    .object({ accessToken: z.string().min(1) })
    .parse(await client()('/auth/login', { email, password }));
  const api = client(accessToken);
  z.object({ activeRole: z.literal(role) }).parse(await api('/me'));
  return api;
}

async function main() {
  const db = new URL(process.env.DATABASE_URL ?? '');
  assert(
    process.env.NODE_ENV === 'development' &&
      process.env.APP_URL === site &&
      db.hostname === 'mysql' &&
      db.pathname === '/cvc_j21',
    'Requires the local J2.1 Docker stack',
  );
  const { store, product } = await provision();
  const supplier = await login(vendor);
  const outsider = await login(other);
  const customer = await login(buyer);
  z.object({
    id: z.literal(store.supplierId),
    name: z.literal(store.name),
    status: z.literal('ACTIVE'),
  }).parse(await supplier('/supplier/profile'));
  z.object({ slug: z.literal(store.slug), status: z.literal('APPROVED') }).parse(
    await supplier('/supplier/store'),
  );
  z.object({
    items: z
      .array(
        z.object({
          id: z.literal(product.id),
          approved: z.literal(true),
          storeVisible: z.literal(true),
          visible: z.literal(true),
        }),
      )
      .length(1),
  }).parse(await supplier('/supplier/products'));
  process.stdout.write('Verified roles, supplier profile, storefront and product.\n');

  async function invite(title: string) {
    const request = identified.extend({ requestNo: z.string() }).parse(
      await customer('/sourcing-requests', {
        title,
        quantity: 300,
        categoryId: product.categoryId,
        sourceStoreSlug: store.slug,
        content: 'Áo thun cotton, in logo một màu, đóng gói từng chiếc.',
        currency: 'VND',
      }),
    );
    const path = '/supplier/requests';
    const list = z
      .object({ items: identified.extend({ invited: z.boolean() }).array() })
      .parse(await supplier(path));
    assert(
      list.items.some((row) => row.id === request.id && row.invited),
      'Missing private invitation',
    );
    assert(
      !page.parse(await outsider(path)).items.some((row) => row.id === request.id),
      'Private request visible to another supplier',
    );
    return request;
  }

  const request = await invite('Áo thun cotton · Đã kiểm thử');
  const submit = '/supplier/requests/' + request.id + '/quotes';
  const rfq = '/sourcing-requests/' + request.id;
  const offer = {
    unitPrice: 55000,
    currency: 'VND',
    moq: 100,
    leadTimeDays: 12,
    validUntil: new Date(Date.now() + 7 * 86400000).toISOString(),
    deliveryTerms: 'FOB Thâm Quyến',
  };
  await outsider(submit, offer, 404);
  const quote = identified.parse(await supplier(submit, offer));
  await outsider(rfq + '/quotes', undefined, 403);
  await outsider('/supplier/quotes/' + quote.id, offer, 404, 'PUT');
  const comparison = z
    .object({
      quotes: z
        .array(
          identified.extend({
            unitPrice: z.coerce.string(),
            currency: z.string(),
            moq: z.number(),
            leadTimeDays: z.number(),
            validUntil: z.string(),
            deliveryTerms: z.string(),
          }),
        )
        .length(1),
    })
    .parse(await customer(rfq + '/quotes'));
  assert.deepEqual(comparison.quotes[0], {
    ...offer,
    id: quote.id,
    unitPrice: String(offer.unitPrice),
  });
  process.stdout.write('Verified invitation, private quote and buyer comparison.\n');

  const { order, dealRoomId } = z
    .object({ order: identified.extend({ status: z.literal('NEGOTIATING') }), dealRoomId: id })
    .parse(await customer(rfq + '/select-quote', { quoteId: quote.id }));
  assert(
    page.parse(await supplier('/orders')).items.some((row) => row.id === order.id),
    'Missing supplier order',
  );
  z.object({ dealRoomId: z.literal(dealRoomId) }).parse(await supplier('/orders/' + order.id));
  const room = '/deal-rooms/' + dealRoomId;
  await supplier(room);
  await outsider(room, undefined, 404);
  await outsider(room + '/messages', undefined, 404);
  const message = identified.parse(
    await supplier(room + '/messages', { body: 'Xin chào, xưởng đã nhận yêu cầu của bạn.' }),
  );
  assert(
    z
      .object({ messages: identified.array() })
      .parse(await customer(room + '/messages'))
      .messages.some((row) => row.id === message.id),
    'Buyer did not receive supplier message',
  );
  assert.equal(await prisma.payment.count(), 0);
  const open = await invite('Áo thun cotton · Mời gửi báo giá');
  const file = '/tmp/j21-' + run + '.txt';
  await writeFile(
    file,
    [
      'CVC J2.1 · Chỉ dùng trên Docker cục bộ. Mở hai cửa sổ trình duyệt riêng biệt (thường và ẩn danh).',
      site + '/login',
      '',
      store.name + ' · Nhà cung cấp',
      vendor.email,
      vendor.password,
      site + '/app/supplier/storefront',
      site + '/app/supplier/products',
      'Gửi báo giá cho phiếu ' + open.requestNo + ' (300 chiếc, MOQ tối đa 300).',
      site + '/app/supplier/requests',
      'Phòng đã có sẵn để thử nhắn tin',
      site + '/app/supplier/orders/' + order.id,
      '',
      'Khách mua',
      buyer.email,
      buyer.password,
      'Xem và chọn báo giá mới',
      site + '/app/buyer/rfqs/' + open.id,
      'Phòng đã có sẵn',
      site + '/app/buyer/orders/' + order.id,
    ].join('\n'),
    { mode: 0o600, flag: 'wx' },
  );
  process.stdout.write(
    'Verified private room, chat and zero payments. Local handoff ' + file + '\n',
  );
}

main()
  .catch((error: unknown) => {
    // Never print response bodies, Prisma arguments or credentials.
    const detail =
      error instanceof z.ZodError
        ? error.issues.map((i) => i.path.join('.') + ' ' + i.code).join(', ')
        : error instanceof assert.AssertionError
          ? error.message
          : error instanceof Error
            ? error.name
            : 'Unknown error';
    process.stderr.write('J2.1 failed: ' + detail + '\n');
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
