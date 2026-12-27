import { randomUUID } from 'node:crypto';

import { hash } from '@node-rs/argon2';
import { Prisma, PrismaClient } from '@prisma/client';
const key = () => 'QA-' + randomUUID().slice(0, 12);
export async function fixture<T>(run: (p: PrismaClient) => Promise<T>) {
  const db = new URL(process.env.DATABASE_URL ?? '');
  if (
    db.hostname !== 'k92-db' ||
    db.pathname !== '/k92' ||
    process.env.NODE_ENV !== 'development' ||
    process.env.RUN_ROLE_WRITES !== '1'
  )
    throw Error('Isolated DB only');
  const p = new PrismaClient();
  try {
    return await run(p);
  } finally {
    await p.$disconnect();
  }
}
export const orderFixture = (total = '100000') =>
  fixture(async (p) => {
    const buyer = await p.user.findUniqueOrThrow({ where: { email: 'buyer@cvc.dev' } });
    const admin = await p.user.findUniqueOrThrow({ where: { email: 'admin@cvc.dev' } });
    const { supplierId } = await p.supplierAccount.findFirstOrThrow({
      where: { user: { email: 'supplier@cvc.dev' } },
    });
    const receiver = await p.receivingAccount.findFirstOrThrow();
    const now = new Date();
    return p.$transaction(async (tx) => {
      const req = await tx.sourcingRequest.create({
        data: { buyerId: buyer.id, title: key(), requestNo: key(), quantity: 10, status: 'OPEN' },
      });
      const order = await tx.order.create({
        data: {
          orderNo: key(),
          buyerId: buyer.id,
          supplierId,
          sourcingRequestId: req.id,
          status: 'RECEIVED',
          stageIndex: 8,
          totalAmount: total,
          depositAmount: '0',
          currency: 'VND',
        },
      });
      await tx.shipment.create({
        data: {
          orderId: order.id,
          carrier: 'QA',
          trackingNo: key(),
          status: 'DELIVERED',
          deliveredAt: now,
          shippedAt: now,
        },
      });
      await tx.payment.create({
        data: {
          paymentNo: key(),
          userId: buyer.id,
          purposeType: 'order',
          purposeId: order.id,
          receivingAccountId: receiver.id,
          amount: total,
          requestedAmount: total,
          approvedAmount: total,
          kind: 'FINAL',
          referenceCode: key(),
          currency: 'VND',
          status: 'APPROVED',
          confirmedById: admin.id,
          confirmedAt: now,
        },
      });
      return order.id;
    });
  });
export const returnedGoods = (days: number) =>
  fixture(async (p) => {
    const member = await p.user.findUniqueOrThrow({ where: { email: 'participant@cvc.dev' } });
    const admin = await p.user.findUniqueOrThrow({ where: { email: 'admin@cvc.dev' } });
    const store = await p.store.findFirstOrThrow({ where: { code: 'ST01' } });
    const product = await p.product.findFirstOrThrow({ where: { sku: 'CVC-004' } });
    const at = new Date(Date.now() - days * 86400000);
    const productId = product.id,
      storeId = store.id;
    return p.$transaction(async (tx) => {
      const lot = await tx.campaign.create({
        data: {
          name: key(),
          capacity: 10,
          createdById: admin.id,
          stage: 'DISTRIBUTION',
          status: 'CLOSED',
          costPrice: '100000',
          retailPrice: '120000',
          participantShareRate: '0.1',
          retailerShareRate: '0.1',
          cvcFeeRate: '0.1',
          returnAfterDays: 45,
          returnBonusRate: '0.03',
        },
      });
      const campaignId = lot.id;
      await tx.campaignLine.create({
        data: { campaignId, productId, plannedQty: 10, unitPrice: '100000' },
      });
      const slot = await tx.participation.create({
        data: {
          campaignId,
          userId: member.id,
          status: 'ACTIVE',
          amountPaid: '1000000',
          unitsBought: 10,
          paidAt: at,
          lines: { create: { productId, unitsBought: 10, unitPrice: '100000' } },
        },
      });
      await tx.allocation.create({
        data: {
          campaignId,
          participationId: slot.id,
          allocatedById: admin.id,
          allocatedAt: at,
          receivedAt: at,
          status: 'RECEIVED',
          kind: 'PICKUP',
          storeId,
          lines: { create: { productId, quantity: 10 } },
        },
      });
      const inventory = await tx.inventoryLot.create({
        data: { campaignId, productId, lotNo: key() },
      });
      await tx.inventoryMovement.create({
        data: {
          lotId: inventory.id,
          storeId,
          type: 'TRANSFER_IN',
          quantity: 10,
          createdById: admin.id,
        },
      });
      await tx.inventoryBalance.create({ data: { lotId: inventory.id, storeId, quantity: 10 } });
      return { slot: slot.id, name: lot.name, lotId: inventory.id, storeId };
    });
  });
export const balanced = (transactionId: string) =>
  fixture(async (p) => {
    if (!transactionId) throw Error('Missing journal');
    const rows = await p.ledgerEntry.findMany({ where: { transactionId } });
    const total = rows.reduce(
      (sum, line) => (line.side === 'DEBIT' ? sum.plus(line.amount) : sum.minus(line.amount)),
      new Prisma.Decimal(0),
    );
    return rows.length >= 2 && total.eq(0);
  });

export const secondReviewer = () =>
  fixture(async (db) => {
    const password = randomUUID();
    const user = await db.user.create({
      data: {
        email: key().toLowerCase() + '@cvc.dev',
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        passwordHash: await hash(password),
        userRoles: { create: [{ role: 'admin' }, { role: 'admin_finance' }] },
        profile: { create: { displayName: 'QA Finance' } },
      },
      select: { id: true, email: true },
    });
    return {
      email: user.email,
      password,
      close: () =>
        fixture(async (p) => {
          await p.$transaction([
            p.session.updateMany({
              where: { userId: user.id, revokedAt: null },
              data: { revokedAt: new Date() },
            }),
            p.user.update({
              where: { id: user.id },
              data: { status: 'DISABLED', passwordHash: null },
            }),
          ]);
        }),
    };
  });
