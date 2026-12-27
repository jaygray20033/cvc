import { randomUUID } from 'node:crypto';

import { hash } from '@node-rs/argon2';
import { PrismaClient, type SourcingStaffRole } from '@prisma/client';

// Only provision fresh accounts on the disposable local QA stack. No production seed.
export async function createJourney(teamAdmin = false) {
  const url = new URL(process.env.DATABASE_URL ?? '');
  if (
    process.env.NODE_ENV !== 'development' ||
    !(
      (process.env.RUN_K92 !== '1' &&
        url.hostname === 'mysql' &&
        url.pathname === '/cvc_j22' &&
        process.env.MAIL_HOST === 'mailpit' &&
        process.env.APP_URL === 'http://127.0.0.1:5212') ||
      (process.env.RUN_K92 === '1' &&
        url.hostname === 'k92-db' &&
        url.pathname === '/k92' &&
        process.env.MAIL_HOST === 'k92-mail' &&
        process.env.APP_URL === 'http://127.0.0.1:5173' &&
        process.env.S3_ENDPOINT === 'http://k92-s3:8333' &&
        process.env.REDIS_URL === 'redis://k92-redis:6379')
    )
  )
    throw new Error('J7.1 needs the isolated J7.1 or K9.2 stack with local mail');
  const db = new PrismaClient();
  const tag = randomUUID().slice(0, 8);
  const users: string[] = [];
  const password = randomUUID();
  const passwordHash = await hash(password);
  async function user(role: string, sourcingRole?: SourcingStaffRole, team = 'CN01') {
    const u = await db.user.create({
      data: {
        email:
          'j71-' +
          tag +
          '-' +
          (sourcingRole ?? role).toLowerCase() +
          '-' +
          users.length +
          '@cvc.dev',
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        passwordHash,
        userRoles: { create: { role } },
        profile: { create: { displayName: 'J71 ' + (sourcingRole ?? role) } },
        sourcingStaffProfile: sourcingRole
          ? {
              create: { sourcingRole, cnTeamCodes: sourcingRole === 'CN_SOURCING' ? [team] : [] },
            }
          : undefined,
      },
      select: { id: true, email: true },
    });
    users.push(u.id);
    return { ...u, password };
  }
  async function close() {
    try {
      const ids = { in: users };
      await db.$transaction([
        // Also invalidate an invitation if a browser assertion failed before explicit revocation.
        db.dealRoomGuestInvite.updateMany({
          where: { createdByUserId: ids, status: { not: 'REVOKED' } },
          data: { status: 'REVOKED' },
        }),
        db.session.updateMany({
          where: { userId: ids, revokedAt: null },
          data: { revokedAt: new Date() },
        }),
        db.sourcingStaffProfile.updateMany({ where: { userId: ids }, data: { isActive: false } }),
        db.user.updateMany({
          where: { id: ids },
          data: { status: 'DISABLED', passwordHash: null },
        }),
        db.category.updateMany({
          where: { slug: { in: ['j71-' + tag, 'j71-child-' + tag] } },
          data: { deletedAt: new Date() },
        }),
      ]);
      // Verify this run's accounts after commit, including early exits during provisioning.
      const [locked, sessions, invites, profiles] = await db.$transaction([
        db.user.count({ where: { id: ids, status: 'DISABLED', passwordHash: null } }),
        db.session.count({ where: { userId: ids, revokedAt: null } }),
        db.dealRoomGuestInvite.count({
          where: { createdByUserId: ids, status: { not: 'REVOKED' } },
        }),
        db.sourcingStaffProfile.count({ where: { userId: ids, isActive: true } }),
      ]);
      if (locked !== users.length || sessions || invites || profiles)
        throw new Error('J7.3 QA access revocation is incomplete');
    } finally {
      await db.$disconnect();
    }
  }
  try {
    const buyer = await user('buyer');
    const sales = await user('sales', 'VN_INTAKE');
    const lead = await user('sales', 'VN_INTAKE_LEAD');
    const cn = await user('sales', 'CN_SOURCING');
    const supplier = await user('supplier');
    const category = await db.category.create({
      data: { slug: 'j71-' + tag, name: 'J71 ' + tag, cnTeamCode: 'CN01' },
    });
    const company = await db.supplier.create({
      data: {
        name: 'J71 ' + tag,
        status: 'ACTIVE',
        country: 'CN',
        accounts: { create: { userId: supplier.id, isPrimary: true } },
      },
    });
    const factory = await db.warehouseSupplier.create({
      data: {
        companyType: 'MANUFACTURER',
        companyAddress: '古镇12',
        mainProducts: 'LED',
        province: '广东',
        city: '中山',
        contactName: '王',
        contactWechat: 'wx-test',
        unifiedSocialCreditCode: ('JR' + tag.replace(/[^a-z0-9]/gi, '').slice(-16))
          .padEnd(18, 'A')
          .toUpperCase(),
        legalNameZh: company.name,
        supplierId: company.id,
        firstSourceChannel: 'INTERNAL_DB',
      },
    });
    const admin = await user('admin');
    if (teamAdmin && process.env.RUN_K92 === '1')
      await db.userRole.create({ data: { userId: admin.id, role: 'admin_super' } });
    return {
      async externalFactory(legalNameZh: string, unifiedSocialCreditCode: string) {
        const supplier = await db.warehouseSupplier.create({
          data: {
            legalNameZh,
            unifiedSocialCreditCode,
            companyType: 'MANUFACTURER',
            province: '广东',
            city: '中山',
            companyAddress: '古镇 12',
            mainProducts: 'LED',
            contactName: '王',
            contactWechat: 'wx-test',
            firstSourceChannel: '1688',
          },
        });
        const product = await db.warehouseProductSpec.create({
          data: { nameVi: 'LED ' + tag, canonicalSpecs: { power: '10 W' } },
        });
        await db.warehouseQuoteHistory.create({
          data: {
            warehouseSupplierId: supplier.id,
            warehouseProductId: product.id,
            supplierModel: 'BD-5E',
            quantity: 10000,
            unitPriceCny: '4.60',
          },
        });
        return supplier.id;
      },
      legacyRequest: () =>
        db.sourcingRequest.create({
          data: {
            requestNo: 'K92-' + tag,
            title: 'Đèn bulb LED 10W',
            buyerId: buyer.id,
            categoryId: category.id,
            quantity: 10000,
          },
        }),
      tag,
      user,
      child: async () =>
        db.category.create({
          data: {
            slug: 'j71-child-' + tag,
            name: 'LED ' + tag,
            parentId: category.id,
            cnTeamCode: 'CN01',
          },
        }),
      admin,
      buyer,
      sales,
      lead,
      cn,
      supplier,
      categoryId: category.id,
      factoryId: factory.id,
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
