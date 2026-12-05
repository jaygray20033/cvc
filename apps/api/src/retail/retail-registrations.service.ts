import { randomBytes } from 'node:crypto';

import {
  holdsRetailQuantity,
  PAYMENT_STATUS_LABELS,
  RECEIVING_ACCOUNT_WARNING,
  resolveBankBin,
  type RetailRegistrationActorRole,
  type RetailRegistrationStatusCode,
  retailRegistrationTransition,
  Role,
} from '@cvc/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ContractType, PaymentStatus, Prisma } from '@prisma/client';

import {
  type ContractVariables,
  DEFAULT_RISK_WARNING,
  formatDateVn,
  formatVnd,
  renderContractTemplate,
} from '../campaigns/participation-contract';
import { AuditService } from '../common/audit/audit.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { ConservationService } from '../common/ledger/conservation.service';
import { LedgerService } from '../common/ledger/ledger.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ReceivingAccountsService } from '../payments/receiving-accounts.service';
import { VietQrService } from '../payments/vietqr.service';
import { PrismaService } from '../prisma/prisma.service';
import { SystemSettingsService } from '../settings/system-settings.service';
import type {
  ApproveRetailDepositInput,
  ApproveRetailRegistrationInput,
  CancelRetailRegistrationInput,
  CreateRetailRegistrationInput,
  ListRetailRegistrationsQueryInput,
  RejectRetailDepositInput,
  RejectRetailRegistrationInput,
  RetailDepositInput,
  SignRetailRegistrationInput,
} from './retail.dto';
import {
  retailDepositTerms,
  type RetailEconomicsSource,
  retailerUnitEarning,
} from './retail-economics';

// P4.40 — a retailer registers a quantity of a listing for a store. Quantity
// is reserved atomically on create (conditional decrement under a row lock,
// the same pattern as P4.31) and released exactly once through
// quantityReleasedAt. The cooperation agreement is signed before any goods can
// be handed over; a deposit, when the lot requires one, follows the P5.11
// proof flow and is approved by finance before the registration turns ACTIVE.
const REGISTRATION_NOT_FOUND = 'Không tìm thấy đăng ký nhận bán.';
const ACTIVE_PAYMENT_STATUSES: PaymentStatus[] = ['AWAITING_PROOF', 'PROOF_SUBMITTED'];
const DEPOSIT_BLOCKING_STATUSES: PaymentStatus[] = ['PROOF_SUBMITTED', 'APPROVED', 'PARTIAL'];

const LISTING_ECONOMICS_SELECT = Prisma.validator<Prisma.CampaignSelect>()({
  id: true,
  name: true,
  stage: true,
  status: true,
  currency: true,
  costPrice: true,
  retailPrice: true,
  logisticsCost: true,
  storageCost: true,
  otherCost: true,
  participantShareRate: true,
  retailerShareRate: true,
  cvcFeeRate: true,
  depositRate: true,
  returnAfterDays: true,
  returnBonusRate: true,
});

const REGISTRATION_INCLUDE = Prisma.validator<Prisma.RetailRegistrationInclude>()({
  listing: {
    include: {
      product: {
        select: {
          id: true,
          sku: true,
          name: true,
          spec: true,
          category: { select: { id: true, name: true, slug: true } },
        },
      },
      store: { select: { id: true, name: true, code: true } },
      campaign: { select: LISTING_ECONOMICS_SELECT },
    },
  },
  store: { select: { id: true, name: true, code: true } },
  user: {
    select: { id: true, email: true, profile: { select: { displayName: true, taxId: true } } },
  },
});

type RegistrationWithRelations = Prisma.RetailRegistrationGetPayload<{
  include: typeof REGISTRATION_INCLUDE;
}>;

const PAYMENT_INCLUDE = Prisma.validator<Prisma.PaymentInclude>()({
  receivingAccount: true,
  proofs: { orderBy: { createdAt: 'desc' } },
});

type PaymentWithRelations = Prisma.PaymentGetPayload<{ include: typeof PAYMENT_INCLUDE }>;

interface RetailLimits {
  minQuantity: number;
  maxQuantity: number;
  depositRate: number;
}

@Injectable()
export class RetailRegistrationsService {
  private readonly logger = new Logger(RetailRegistrationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SystemSettingsService,
    private readonly notifications: NotificationsService,
    private readonly ledger: LedgerService,
    private readonly conservation: ConservationService,
    private readonly audit: AuditService,
    private readonly receivingAccounts: ReceivingAccountsService,
    private readonly vietQr: VietQrService,
    private readonly config: ConfigService,
  ) {}

  private assertSimulatedSignAllowed(): void {
    const nodeEnv = this.config.get<string>('app.nodeEnv', 'development');
    const enableSimulation = this.config.get<boolean>('app.enableSimulation', false);
    const allowed =
      nodeEnv !== 'production' &&
      process.env.DISABLE_SIMULATED_SIGN !== '1' &&
      (nodeEnv === 'test' || Boolean(process.env.JEST_WORKER_ID) || enableSimulation);
    if (!allowed) {
      throw this.conflict(
        'SIMULATED_SIGN_DISABLED',
        'Đường ký nhanh giả lập chỉ cho phép trong môi trường test. Vui lòng thực hiện ký hợp đồng qua ContractProvider.',
      );
    }
  }

  // ------------------------------------------------ register (P4.40 create)

  async create(actor: AccessPayload, input: CreateRetailRegistrationInput) {
    const listing = await this.prisma.resaleListing.findFirst({
      where: { id: input.listingId, isActive: true, deletedAt: null },
      include: {
        product: { select: { id: true, sku: true, name: true } },
        store: { select: { id: true, name: true, code: true } },
        campaign: { select: LISTING_ECONOMICS_SELECT },
      },
    });
    if (!listing) throw new NotFoundException('Mặt hàng nhận bán không tồn tại hoặc đã ngừng bán.');
    const store = await this.prisma.store.findFirst({
      where: { id: input.storeId, deletedAt: null, isActive: true },
      select: { id: true, name: true },
    });
    if (!store) throw new NotFoundException('Cửa hàng không tồn tại hoặc đã ngừng hoạt động.');

    const limits = await this.retailLimits();
    if (input.quantity < limits.minQuantity) {
      throw this.conflict(
        'RETAIL_QUANTITY_BELOW_MIN',
        `Số lượng tối thiểu cho mỗi đăng ký là ${limits.minQuantity}.`,
      );
    }
    if (limits.maxQuantity > 0 && input.quantity > limits.maxQuantity) {
      throw this.conflict(
        'RETAIL_QUANTITY_ABOVE_MAX',
        `Số lượng tối đa cho mỗi đăng ký là ${limits.maxQuantity}.`,
      );
    }

    const source = this.economicsSource(listing.campaign);
    const unitEarning = retailerUnitEarning(
      source,
      listing.retailerShareAmount ? this.toNumber(listing.retailerShareAmount) : 0,
    );
    const deposit = this.depositTerms(listing, limits, input.quantity);

    const created = await this.prisma.$transaction(async (tx) => {
      await this.lockListing(tx, input.listingId);
      const fresh = await tx.resaleListing.findUnique({
        where: { id: input.listingId },
        select: {
          id: true,
          quantityRemaining: true,
          isActive: true,
          deletedAt: true,
          salePrice: true,
          currency: true,
        },
      });
      if (!fresh || !fresh.isActive || fresh.deletedAt) {
        throw this.conflict(
          'LISTING_NOT_AVAILABLE',
          'Mặt hàng vừa ngừng bán, vui lòng chọn mặt hàng khác.',
        );
      }
      if (fresh.quantityRemaining < input.quantity) {
        throw this.conflict(
          'LISTING_QUANTITY_EXCEEDED',
          `Mặt hàng chỉ còn ${fresh.quantityRemaining} đơn vị, không đủ ${input.quantity} đơn vị bạn đăng ký.`,
          { requested: input.quantity, remaining: fresh.quantityRemaining },
        );
      }
      const changed = await tx.resaleListing.updateMany({
        where: {
          id: input.listingId,
          isActive: true,
          deletedAt: null,
          quantityRemaining: { gte: input.quantity },
        },
        data: { quantityRemaining: { decrement: input.quantity } },
      });
      if (changed.count === 0) {
        throw this.conflict(
          'LISTING_QUANTITY_EXCEEDED',
          'Số lượng còn lại vừa thay đổi, vui lòng tải lại và đăng ký lại.',
        );
      }
      return tx.retailRegistration.create({
        data: {
          registrationNo: await this.uniqueRegistrationNo(tx),
          listingId: input.listingId,
          userId: actor.sub,
          storeId: input.storeId,
          quantity: input.quantity,
          status: 'REGISTERED',
          salePrice: fresh.salePrice,
          retailerShareAmount: new Prisma.Decimal(unitEarning),
          currency: fresh.currency,
          depositRequired: deposit.required,
          depositRate: new Prisma.Decimal(deposit.rate),
          depositAmount: new Prisma.Decimal(deposit.amount),
          note: input.note ?? null,
        },
        include: REGISTRATION_INCLUDE,
      });
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'retail.registration.created',
      entityType: 'retail_registration',
      entityId: created.id,
      after: {
        status: created.status,
        listingId: created.listingId,
        storeId: created.storeId,
        quantity: created.quantity,
        depositRequired: created.depositRequired,
        depositAmount: created.depositAmount.toString(),
      },
    });
    await this.notifications.emit('retail.registration_created', actor.sub, {
      productName: listing.product.name,
      storeName: store.name,
      quantity: input.quantity,
      depositAmount: created.depositAmount.toString(),
    });
    await this.notifyAdmins('retail.registration_pending_approval', {
      registrationNo: created.registrationNo,
      productName: listing.product.name,
      storeName: store.name,
      quantity: input.quantity,
      retailerEmail: created.user.email,
    });
    this.logger.log(
      { registrationId: created.id, listingId: input.listingId, quantity: input.quantity },
      'retail registration created',
    );
    return this.registrationView(created, actor);
  }

  // ---------------------------------------------------------------- reads

  async listMine(actor: AccessPayload, query: ListRetailRegistrationsQueryInput) {
    const where: Prisma.RetailRegistrationWhereInput = { userId: actor.sub };
    if (query.status) where.status = query.status;
    if (query.listingId) where.listingId = query.listingId;
    return this.listPage(where, query, actor);
  }

  async listForAdmin(query: ListRetailRegistrationsQueryInput) {
    const where: Prisma.RetailRegistrationWhereInput = {};
    if (query.status) where.status = query.status;
    if (query.listingId) where.listingId = query.listingId;
    if (query.userId) where.userId = query.userId;
    return this.listPage(where, query, null);
  }

  async detail(actor: AccessPayload, registrationId: string) {
    const registration = await this.loadRegistration(registrationId);
    this.assertCanView(registration, actor);
    const [contract, payments] = await Promise.all([
      this.prisma.contract.findFirst({
        where: { ownerType: 'retail_registration', ownerId: registrationId },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          providerRef: true,
          status: true,
          templateVersion: true,
          createdAt: true,
        },
      }),
      this.prisma.payment.findMany({
        where: { purposeType: 'retail_registration', purposeId: registrationId },
        orderBy: { createdAt: 'desc' },
        include: PAYMENT_INCLUDE,
      }),
    ]);
    return {
      ...this.registrationView(registration, actor),
      contract,
      payments: payments.map((payment) => this.paymentView(payment)),
    };
  }

  // GET /retail/registrations/:id/contract — the agreement the retailer signs.
  async contractText(actor: AccessPayload, registrationId: string) {
    const registration = await this.loadRegistration(registrationId);
    this.assertCanView(registration, actor);
    const template = await this.loadTemplate();
    const vars = await this.templateVars(registration);
    const existing = await this.prisma.contract.findFirst({
      where: { ownerType: 'retail_registration', ownerId: registrationId },
      orderBy: { createdAt: 'desc' },
      select: { id: true, providerRef: true, status: true },
    });
    return {
      registrationId,
      templateId: template.id,
      templateVersion: template.version,
      contractNo: existing?.providerRef ?? null,
      contractStatus: existing?.status ?? null,
      depositRequired: registration.depositRequired,
      depositAmount: registration.depositAmount.toString(),
      content: renderContractTemplate(template.content, {
        ...vars,
        contractNo: existing?.providerRef,
      }),
    };
  }

  // ---------------------------------------------------------------- sign

  async sign(actor: AccessPayload, registrationId: string, input: SignRetailRegistrationInput) {
    this.assertSimulatedSignAllowed();
    const registration = await this.loadRegistration(registrationId);
    if (registration.userId !== actor.sub) {
      throw new ForbiddenException('Chỉ điểm bán đăng ký mới ký thỏa thuận của mình.');
    }
    if (registration.status !== 'PENDING_SIGN') {
      throw this.conflict(
        'RETAIL_NOT_READY_TO_SIGN',
        'Đăng ký chưa được admin duyệt hoặc đã ký trước đó.',
      );
    }
    const target: RetailRegistrationStatusCode = registration.depositRequired
      ? 'PENDING_DEPOSIT'
      : 'ACTIVE';
    this.assertTransition(registration.status, target, 'retailer');

    const template = await this.loadTemplate();
    const contractNo = `CVC-RT-${hex(5)}`;
    const vars = await this.templateVars(registration);
    const content = renderContractTemplate(template.content, { ...vars, contractNo });
    const now = new Date();

    const signed = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.retailRegistration.updateMany({
        where: { id: registration.id, status: 'PENDING_SIGN' },
        data: {
          status: target,
          signedAt: now,
          ...(target === 'ACTIVE' ? { activatedAt: now, depositPaidAt: now } : {}),
        },
      });
      if (changed.count === 0) {
        throw this.conflict('RETAIL_CHANGED', 'Đăng ký vừa thay đổi trạng thái, vui lòng tải lại.');
      }
      const contract = await tx.contract.create({
        data: {
          ownerType: 'retail_registration',
          ownerId: registration.id,
          templateId: template.id,
          templateVersion: template.version,
          status: 'PENDING_SIGNATURE',
          providerRef: contractNo,
          versions: { create: { version: 1, content } },
          parties: {
            create: [
              {
                role: 'retailer',
                displayName: vars.retailerName as string,
                userId: registration.userId,
              },
              { role: 'cvc', displayName: 'Công ty TNHH CVC' },
            ],
          },
        },
        select: { id: true, parties: { select: { id: true, role: true } } },
      });
      const retailerParty = contract.parties.find((party) => party.role === 'retailer');
      if (retailerParty) {
        await tx.contractSignature.create({
          data: {
            contractId: contract.id,
            partyId: retailerParty.id,
            method: input.method,
            signedByUserId: actor.sub,
            signedAt: now,
          },
        });
      }
      await tx.contract.update({
        where: { id: contract.id },
        data: { status: 'SIGNED' },
        select: { id: true },
      });
      return { contractId: contract.id };
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'retail.registration.signed',
      entityType: 'retail_registration',
      entityId: registration.id,
      before: { status: 'PENDING_SIGN' },
      after: { status: target, contractNo, contractId: signed.contractId },
    });
    if (target === 'ACTIVE') {
      await this.notifications.emit('retail.registration_active', registration.userId, {
        productName: registration.listing.product.name,
        storeName: registration.store.name,
        quantity: registration.quantity,
      });
    } else {
      await this.notifications.emit('retail.registration_signed', registration.userId, {
        productName: registration.listing.product.name,
        storeName: registration.store.name,
        quantity: registration.quantity,
        depositAmount: registration.depositAmount.toString(),
      });
    }
    this.logger.log({ registrationId, target, contractNo }, 'retail cooperation agreement signed');
    return {
      registrationId,
      status: target,
      contractId: signed.contractId,
      contractNo,
      signedAt: now.toISOString(),
      depositRequired: registration.depositRequired,
      depositAmount: registration.depositAmount.toString(),
    };
  }

  // -------------------------------------------------------------- deposit

  // POST /retail/registrations/:id/deposit — called without proof fields this
  // returns the bank transfer request; with all proof fields it also stores
  // the P5.11 screenshot for finance review.
  async deposit(actor: AccessPayload, registrationId: string, input: RetailDepositInput) {
    const registration = await this.loadRegistration(registrationId);
    if (registration.userId !== actor.sub) {
      throw new ForbiddenException('Chỉ điểm bán đăng ký mới nộp đặt cọc.');
    }
    if (registration.status !== 'PENDING_DEPOSIT') {
      throw this.conflict(
        'RETAIL_NOT_READY_FOR_DEPOSIT',
        'Cần ký thỏa thuận trước khi nộp đặt cọc (và đăng ký phải đang chờ cọc).',
      );
    }
    if (!registration.depositRequired || registration.depositAmount.lte(0)) {
      throw this.conflict('DEPOSIT_NOT_REQUIRED', 'Đăng ký này không yêu cầu đặt cọc.');
    }
    const hasProof = input.fileObjectId !== undefined;
    const proofMeta = hasProof ? await this.assertProofFile(actor, input) : null;

    const now = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      let payment = await tx.payment.findFirst({
        where: { purposeType: 'retail_registration', purposeId: registrationId },
        orderBy: { createdAt: 'desc' },
        include: PAYMENT_INCLUDE,
      });
      let reused = false;
      if (payment && (payment.status === 'APPROVED' || payment.status === 'PARTIAL')) {
        throw this.conflict('DEPOSIT_ALREADY_APPROVED', 'Khoản đặt cọc đã được duyệt.');
      }
      if (payment && payment.status === 'PROOF_SUBMITTED') {
        if (!hasProof) return { payment, reused: true, proofSubmitted: false };
        throw this.conflict(
          'DEPOSIT_PROOF_ALREADY_SUBMITTED',
          'Minh chứng đặt cọc đã được nộp và đang chờ duyệt.',
        );
      }
      if (payment && payment.status === 'AWAITING_PROOF' && payment.dueAt && payment.dueAt < now) {
        await tx.payment.update({
          where: { id: payment.id },
          data: { status: 'EXPIRED', expiredAt: now },
        });
        payment = null;
      }
      if (payment && payment.status === 'REJECTED') {
        payment = null;
      }
      if (!payment) {
        const receivingAccount = await this.receivingAccounts.resolveActiveForPurpose(
          'DEPOSIT',
          tx,
        );
        if (!receivingAccount) {
          throw this.conflict(
            'NO_RECEIVING_ACCOUNT',
            'Chưa có tài khoản nhận tiền đang hoạt động; liên hệ admin.',
          );
        }
        const proofDueDays = await this.proofDueDays();
        payment = await tx.payment.create({
          data: {
            paymentNo: await this.uniqueValue('paymentNo', () => `CVC-PAY-${hex(6)}`, tx),
            userId: registration.userId,
            purposeType: 'retail_registration',
            purposeId: registrationId,
            kind: 'DEPOSIT',
            amount: registration.depositAmount,
            requestedAmount: registration.depositAmount,
            referenceCode: await this.uniqueReference(tx),
            receivingAccountId: receivingAccount.id,
            currency: registration.currency,
            status: 'AWAITING_PROOF',
            dueAt: new Date(now.getTime() + proofDueDays * 86_400_000),
            note: `Đặt cọc đăng ký nhận bán ${registration.registrationNo}`,
          },
          include: PAYMENT_INCLUDE,
        });
      } else {
        reused = true;
      }
      if (!hasProof) return { payment, reused, proofSubmitted: false };

      const changed = await tx.payment.updateMany({
        where: { id: payment.id, status: 'AWAITING_PROOF' },
        data: { status: 'PROOF_SUBMITTED', proofSubmittedAt: now },
      });
      if (changed.count === 0) {
        throw this.conflict('INVALID_PAYMENT_STATE', 'Yêu cầu đặt cọc vừa thay đổi trạng thái.');
      }
      if (input.transactionRef) {
        const existingRef = await tx.paymentProofRef.findUnique({
          where: { transactionRef: input.transactionRef },
          select: { paymentId: true },
        });
        if (!existingRef) {
          await tx.paymentProofRef.create({
            data: { transactionRef: input.transactionRef, paymentId: payment.id },
          });
        } else if (existingRef.paymentId !== payment.id) {
          throw this.conflict(
            'DUPLICATE_TRANSACTION_REF',
            'Mã giao dịch đã được dùng cho giao dịch khác.',
          );
        }
      }
      const createdProof = await tx.paymentProof.create({
        data: {
          paymentId: payment.id,
          fileObjectId: input.fileObjectId,
          sha256: proofMeta!.sha256,
          amount: input.amount,
          transferredAt: input.transferredAt,
          senderBank: input.senderBank,
          transactionRef: input.transactionRef,
          note: input.note ?? null,
          uploadedById: actor.sub,
        },
        select: { id: true },
      });
      await tx.paymentProofFile.create({
        data: {
          proofId: createdProof.id,
          paymentId: payment.id,
          fileObjectId: input.fileObjectId,
          sha256: proofMeta!.sha256,
          mime: proofMeta!.mime,
          sizeBytes: proofMeta!.sizeBytes,
          width: proofMeta!.width,
          height: proofMeta!.height,
          sortOrder: 0,
        },
      });
      const fresh = await tx.payment.findUniqueOrThrow({
        where: { id: payment.id },
        include: PAYMENT_INCLUDE,
      });
      return { payment: fresh, reused: false, proofSubmitted: true };
    });

    if (result.proofSubmitted) {
      await this.notifyAdmins('retail.deposit_submitted', {
        registrationNo: registration.registrationNo,
        paymentNo: result.payment.paymentNo,
        referenceCode: result.payment.referenceCode,
        amount: result.payment.amount.toString(),
        retailerEmail: registration.user.email,
      });
    }
    this.logger.log(
      { registrationId, paymentId: result.payment.id, proofSubmitted: result.proofSubmitted },
      'retail deposit request',
    );
    return {
      registrationId,
      depositRequired: true,
      depositAmount: registration.depositAmount.toString(),
      reused: result.reused,
      payment: this.paymentView(result.payment),
    };
  }

  // -------------------------------------------------------- retailer cancel

  async cancel(actor: AccessPayload, registrationId: string, input: CancelRetailRegistrationInput) {
    const registration = await this.loadRegistration(registrationId);
    const owner = registration.userId === actor.sub;
    if (!owner && actor.role !== Role.Admin) {
      throw new ForbiddenException('Chỉ điểm bán hoặc admin mới hủy đăng ký.');
    }
    if (!['REGISTERED', 'PENDING_SIGN', 'PENDING_DEPOSIT'].includes(registration.status)) {
      throw this.conflict('RETAIL_CANNOT_CANCEL', 'Đăng ký ở trạng thái này không thể hủy.');
    }
    await this.assertNoDepositMoney(registrationId);
    this.assertTransition(registration.status, 'CANCELLED', owner ? 'retailer' : 'admin');

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await this.releaseQuantity(tx, registration, now);
      const changed = await tx.retailRegistration.updateMany({
        where: { id: registration.id, status: registration.status },
        data: {
          status: 'CANCELLED',
          cancelledAt: now,
          cancelReason: input.reason ?? 'Điểm bán hủy đăng ký',
        },
      });
      if (changed.count === 0) {
        throw this.conflict('RETAIL_CHANGED', 'Đăng ký vừa thay đổi trạng thái, vui lòng tải lại.');
      }
      await this.expirePayments(tx, registration.id, now);
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'retail.registration.cancelled',
      entityType: 'retail_registration',
      entityId: registration.id,
      before: { status: registration.status },
      after: { status: 'CANCELLED', reason: input.reason ?? null },
    });
    await this.notifications.emit('retail.registration_cancelled', registration.userId, {
      productName: registration.listing.product.name,
      storeName: registration.store.name,
      quantity: registration.quantity,
      reason: input.reason ?? 'Điểm bán hủy đăng ký',
    });
    return this.detail(actor, registration.id);
  }

  // ----------------------------------------------------------- admin queue

  async approve(
    actor: AccessPayload,
    registrationId: string,
    input: ApproveRetailRegistrationInput,
  ) {
    const registration = await this.loadRegistration(registrationId);
    if (registration.status !== 'REGISTERED') {
      throw this.conflict(
        'RETAIL_NOT_AWAITING_APPROVAL',
        'Chỉ duyệt được đăng ký đang ở trạng thái REGISTERED.',
      );
    }
    this.assertTransition(registration.status, 'PENDING_SIGN', 'admin');
    const now = new Date();
    const changed = await this.prisma.retailRegistration.updateMany({
      where: { id: registration.id, status: 'REGISTERED' },
      data: { status: 'PENDING_SIGN', approvedById: actor.sub, approvedAt: now },
    });
    if (changed.count === 0) {
      throw this.conflict('RETAIL_CHANGED', 'Đăng ký vừa được xử lý bởi người khác.');
    }
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'retail.registration.approved',
      entityType: 'retail_registration',
      entityId: registration.id,
      before: { status: 'REGISTERED' },
      after: { status: 'PENDING_SIGN', note: input.note ?? null },
    });
    await this.notifications.emit('retail.registration_approved', registration.userId, {
      productName: registration.listing.product.name,
      storeName: registration.store.name,
      quantity: registration.quantity,
    });
    this.logger.log({ registrationId, actor: actor.sub }, 'retail registration approved');
    return this.detail(actor, registration.id);
  }

  async reject(actor: AccessPayload, registrationId: string, input: RejectRetailRegistrationInput) {
    const registration = await this.loadRegistration(registrationId);
    if (!['REGISTERED', 'PENDING_SIGN'].includes(registration.status)) {
      throw this.conflict(
        'RETAIL_CANNOT_REJECT',
        'Chỉ từ chối được đăng ký chưa ký hoặc chưa phát sinh đặt cọc.',
      );
    }
    await this.assertNoDepositMoney(registrationId);
    this.assertTransition(registration.status, 'REJECTED', 'admin');
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await this.releaseQuantity(tx, registration, now);
      const changed = await tx.retailRegistration.updateMany({
        where: { id: registration.id, status: registration.status },
        data: {
          status: 'REJECTED',
          rejectedById: actor.sub,
          rejectedAt: now,
          rejectionReason: input.reason,
        },
      });
      if (changed.count === 0) {
        throw this.conflict('RETAIL_CHANGED', 'Đăng ký vừa được xử lý bởi người khác.');
      }
      await this.expirePayments(tx, registration.id, now);
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'retail.registration.rejected',
      entityType: 'retail_registration',
      entityId: registration.id,
      before: { status: registration.status },
      after: { status: 'REJECTED', reason: input.reason },
    });
    await this.notifications.emit('retail.registration_rejected', registration.userId, {
      productName: registration.listing.product.name,
      storeName: registration.store.name,
      quantity: registration.quantity,
      reason: input.reason,
    });
    return this.detail(actor, registration.id);
  }

  // -------------------------------------------------------- deposit review

  async approveDeposit(
    actor: AccessPayload,
    registrationId: string,
    input: ApproveRetailDepositInput,
  ) {
    const registration = await this.loadRegistration(registrationId);
    if (registration.status !== 'PENDING_DEPOSIT') {
      throw this.conflict('RETAIL_NOT_AWAITING_DEPOSIT', 'Đăng ký không ở trạng thái chờ đặt cọc.');
    }
    const payment = await this.prisma.payment.findFirst({
      where: {
        purposeType: 'retail_registration',
        purposeId: registrationId,
        status: 'PROOF_SUBMITTED',
      },
      orderBy: { createdAt: 'desc' },
      include: PAYMENT_INCLUDE,
    });
    if (!payment) {
      throw this.conflict(
        'INVALID_PAYMENT_STATE',
        'Không có minh chứng đặt cọc chờ duyệt cho đăng ký này.',
      );
    }
    const received = new Prisma.Decimal(input.receivedAmount);
    const requested = new Prisma.Decimal(payment.requestedAmount ?? payment.amount);
    if (received.gt(requested)) {
      throw new BadRequestException({
        code: 'RECEIVED_ABOVE_REQUESTED',
        message: `Số tiền nhận (${received}) lớn hơn số cần đặt cọc (${requested}).`,
      });
    }
    const missing = requested.minus(received);
    const partial = missing.gt(0);
    const now = new Date();
    const proofDueDays = await this.proofDueDays();
    const thresholdNumber = await this.settings.get<number>('payments.dualApprovalThreshold');
    const threshold = new Prisma.Decimal(thresholdNumber);
    const needsTwoLayers =
      payment.requiresSecondApproval ||
      (threshold.gt(0) && Prisma.Decimal.max(requested, received).gte(threshold));

    if (needsTwoLayers && payment.approvalCount === 0) {
      const changed = await this.prisma.payment.updateMany({
        where: { id: payment.id, status: 'PROOF_SUBMITTED', approvalCount: 0 },
        data: {
          requiresSecondApproval: true,
          approvalCount: 1,
          firstApprovedById: actor.sub,
          firstApprovedAt: now,
          firstApprovedAmount: received,
          note: input.note ?? payment.note,
        },
      });
      if (changed.count === 0) {
        throw this.conflict('INVALID_PAYMENT_STATE', 'Yêu cầu vừa được xử lý bởi người khác.');
      }
      await this.notifyAdmins('payment.second_approval_needed', {
        paymentNo: payment.paymentNo,
        referenceCode: payment.referenceCode,
        amount: received.toString(),
        currency: payment.currency,
      });
      return {
        registrationId: registration.id,
        status: registration.status,
        ledgerTransactionId: null,
        followUpPaymentId: null,
        depositAmount: registration.depositAmount.toString(),
        awaitingSecondApproval: true,
      };
    }

    if (needsTwoLayers && payment.approvalCount === 1) {
      if (payment.firstApprovedById === actor.sub) {
        throw this.conflict(
          'PAYMENT_SECOND_APPROVER_REQUIRED',
          'Khoản đặt cọc trên ngưỡng bắt buộc hai admin tài chính khác nhau duyệt hai lớp.',
        );
      }
      if (payment.firstApprovedAmount && !received.eq(payment.firstApprovedAmount)) {
        throw this.conflict(
          'APPROVAL_AMOUNT_MISMATCH',
          `Số tiền duyệt lớp 2 (${received}) không khớp với số tiền lớp 1 (${payment.firstApprovedAmount}).`,
        );
      }
    }

    const expectedApprovalCount = needsTwoLayers ? 1 : 0;

    const result = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.payment.updateMany({
        where: { id: payment.id, status: 'PROOF_SUBMITTED', approvalCount: expectedApprovalCount },
        data: {
          status: partial ? 'PARTIAL' : 'APPROVED',
          amount: received,
          approvedAmount: received,
          confirmedById: actor.sub,
          confirmedAt: now,
          receivedAt: payment.proofs[0]?.transferredAt ?? now,
          requiresSecondApproval: needsTwoLayers,
          approvalCount: needsTwoLayers ? 2 : 1,
          ...(needsTwoLayers
            ? { secondApprovedById: actor.sub, secondApprovedAt: now }
            : {
                firstApprovedById: actor.sub,
                firstApprovedAt: now,
                firstApprovedAmount: received,
              }),
          note: input.note ?? payment.note,
        },
      });
      if (changed.count === 0) {
        throw this.conflict('INVALID_PAYMENT_STATE', 'Yêu cầu vừa được xử lý bởi người khác.');
      }
      const ledger = await this.ledger.post(tx, {
        type: 'PAYMENT',
        refType: 'retail_deposit',
        refId: payment.id,
        currency: payment.currency,
        createdById: actor.sub,
        note: `Duyệt đặt cọc nhận bán ${registration.registrationNo}`,
        idempotencyKey: `retail-deposit:${payment.id}`,
        lines: [
          {
            accountCode: 'CVC-BANK',
            accountName: 'Tiền gửi ngân hàng CVC',
            accountType: 'ASSET',
            side: 'DEBIT',
            amount: received,
          },
          {
            accountCode: `CUS-${registration.userId}`,
            accountName: `Điểm bán nhận hàng ${registration.userId}`,
            accountType: 'LIABILITY',
            side: 'CREDIT',
            amount: received,
          },
        ],
      });
      if (ledger.alreadyPosted) {
        throw this.conflict('PAYMENT_ALREADY_POSTED', 'Khoản đặt cọc này đã được ghi sổ cái.');
      }
      await tx.wallet.updateMany({
        where: { userId: registration.userId },
        data: { balance: { increment: received } },
      });

      let followUpId: string | null = null;
      if (partial) {
        const account = await this.receivingAccounts.resolveActiveForPurpose('DEPOSIT', tx);
        if (!account) {
          throw this.conflict(
            'NO_RECEIVING_ACCOUNT',
            'Chưa có tài khoản nhận tiền đang hoạt động.',
          );
        }
        const followUp = await tx.payment.create({
          data: {
            paymentNo: await this.uniqueValue('paymentNo', () => `CVC-PAY-${hex(6)}`, tx),
            userId: registration.userId,
            purposeType: 'retail_registration',
            purposeId: registration.id,
            kind: 'DEPOSIT',
            amount: missing,
            requestedAmount: missing,
            referenceCode: await this.uniqueReference(tx),
            receivingAccountId: account.id,
            currency: payment.currency,
            status: 'AWAITING_PROOF',
            dueAt: new Date(now.getTime() + proofDueDays * 86_400_000),
            note: `Phần đặt cọc còn thiếu của ${payment.paymentNo}`,
          },
          select: { id: true },
        });
        followUpId = followUp.id;
      } else {
        const activated = await tx.retailRegistration.updateMany({
          where: { id: registration.id, status: 'PENDING_DEPOSIT' },
          data: { status: 'ACTIVE', depositPaidAt: now, activatedAt: now },
        });
        if (activated.count === 0) {
          throw this.conflict('RETAIL_CHANGED', 'Đăng ký vừa thay đổi trạng thái.');
        }
      }
      return { ledgerTransactionId: ledger.transactionId, followUpId, partial, missing };
    });

    await this.conservation.runAfter('retail_deposit.approve');
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'retail.deposit.approved',
      entityType: 'retail_registration',
      entityId: registration.id,
      after: {
        paymentId: payment.id,
        received: received.toString(),
        partial: result.partial,
        ledgerTransactionId: result.ledgerTransactionId,
      },
    });
    await this.notifications.emit('retail.deposit_approved', registration.userId, {
      productName: registration.listing.product.name,
      storeName: registration.store.name,
      amountPaid: received.toString(),
      status: result.partial ? 'PENDING_DEPOSIT' : 'ACTIVE',
    });
    if (result.followUpId) {
      await this.notifications.emit('retail.deposit_follow_up', registration.userId, {
        productName: registration.listing.product.name,
        missingAmount: result.missing.toString(),
      });
    }
    const fresh = await this.loadRegistration(registration.id);
    return {
      registrationId: registration.id,
      status: fresh.status,
      ledgerTransactionId: result.ledgerTransactionId,
      followUpPaymentId: result.followUpId,
      depositAmount: fresh.depositAmount.toString(),
    };
  }

  async rejectDeposit(
    actor: AccessPayload,
    registrationId: string,
    input: RejectRetailDepositInput,
  ) {
    const registration = await this.loadRegistration(registrationId);
    const payment = await this.prisma.payment.findFirst({
      where: {
        purposeType: 'retail_registration',
        purposeId: registrationId,
        status: 'PROOF_SUBMITTED',
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    if (!payment) {
      throw this.conflict(
        'INVALID_PAYMENT_STATE',
        'Chỉ từ chối được minh chứng đặt cọc đang chờ duyệt.',
      );
    }
    await this.prisma.payment.update({
      where: { id: payment.id },
      data: {
        status: 'REJECTED',
        confirmedById: actor.sub,
        confirmedAt: new Date(),
        requiresSecondApproval: false,
        approvalCount: 0,
        firstApprovedById: null,
        firstApprovedAt: null,
        firstApprovedAmount: null,
        secondApprovedById: null,
        secondApprovedAt: null,
        note: input.reason,
      },
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'retail.deposit.rejected',
      entityType: 'retail_registration',
      entityId: registrationId,
      after: { paymentId: payment.id, reason: input.reason },
    });
    await this.notifications.emit('retail.deposit_rejected', registration.userId, {
      productName: registration.listing.product.name,
      reason: input.reason,
    });
    return { registrationId, paymentId: payment.id, status: 'REJECTED' as const };
  }

  // ---------------------------------------------------------------- helpers

  private async listPage(
    where: Prisma.RetailRegistrationWhereInput,
    query: ListRetailRegistrationsQueryInput,
    actor: AccessPayload | null,
  ) {
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.retailRegistration.count({ where }),
      this.prisma.retailRegistration.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: REGISTRATION_INCLUDE,
      }),
    ]);
    return {
      items: rows.map((row) => this.registrationView(row, actor)),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  private async loadRegistration(registrationId: string): Promise<RegistrationWithRelations> {
    const registration = await this.prisma.retailRegistration.findUnique({
      where: { id: registrationId },
      include: REGISTRATION_INCLUDE,
    });
    if (!registration) throw new NotFoundException(REGISTRATION_NOT_FOUND);
    return registration;
  }

  private assertCanView(registration: RegistrationWithRelations, actor: AccessPayload): void {
    if (registration.userId === actor.sub) return;
    if (actor.role === Role.Admin || actor.role === Role.Sales) return;
    throw new NotFoundException(REGISTRATION_NOT_FOUND);
  }

  private assertTransition(
    from: RetailRegistrationStatusCode,
    to: RetailRegistrationStatusCode,
    role: RetailRegistrationActorRole,
  ): void {
    const result = retailRegistrationTransition({ status: from }, to, { role });
    if (!result.ok) {
      throw result.code === 'FORBIDDEN'
        ? new ForbiddenException(result.message)
        : this.conflict('INVALID_RETAIL_STATE', result.message);
    }
  }

  private async retailLimits(): Promise<RetailLimits> {
    const [minQuantity, maxQuantity, depositRate] = await Promise.all([
      this.settings.get<number>('retail.minQuantity'),
      this.settings.get<number>('retail.maxQuantity'),
      this.settings.get<number>('retail.depositRate'),
    ]);
    return {
      minQuantity: minQuantity && minQuantity > 0 ? minQuantity : 1,
      maxQuantity: maxQuantity && maxQuantity > 0 ? maxQuantity : 0,
      depositRate: depositRate && depositRate > 0 ? depositRate : 0,
    };
  }

  private economicsSource(
    campaign: RegistrationWithRelations['listing']['campaign'],
  ): RetailEconomicsSource | null {
    if (!campaign) return null;
    return {
      costPrice: this.toNumber(campaign.costPrice),
      retailPrice: this.toNumber(campaign.retailPrice),
      logisticsCost: this.toNumber(campaign.logisticsCost),
      storageCost: this.toNumber(campaign.storageCost),
      otherCost: this.toNumber(campaign.otherCost),
      participantShareRate: this.toNumber(campaign.participantShareRate),
      retailerShareRate: this.toNumber(campaign.retailerShareRate),
      cvcFeeRate: this.toNumber(campaign.cvcFeeRate),
    };
  }

  private depositTerms(
    listing: {
      salePrice: Prisma.Decimal;
      campaign: RegistrationWithRelations['listing']['campaign'];
    },
    limits: RetailLimits,
    quantity: number,
  ) {
    const rate = listing.campaign
      ? this.toNumber(listing.campaign.depositRate)
      : limits.depositRate;
    const base = listing.campaign
      ? this.toNumber(listing.campaign.costPrice)
      : this.toNumber(listing.salePrice);
    return retailDepositTerms({ base, quantity, rate });
  }

  private registrationView(registration: RegistrationWithRelations, actor: AccessPayload | null) {
    const owner = actor ? registration.userId === actor.sub : false;
    return {
      id: registration.id,
      registrationNo: registration.registrationNo,
      status: registration.status,
      quantity: registration.quantity,
      salePrice: this.toNumber(registration.salePrice),
      retailerShareAmount: this.toNumber(registration.retailerShareAmount),
      totalRetailerEarning: this.toNumber(registration.retailerShareAmount) * registration.quantity,
      currency: registration.currency,
      depositRequired: registration.depositRequired,
      depositRate: this.toNumber(registration.depositRate),
      depositAmount: this.toNumber(registration.depositAmount),
      listing: {
        id: registration.listing.id,
        title: registration.listing.title,
        product: registration.listing.product,
        store: registration.listing.store,
        campaign: registration.listing.campaign
          ? { id: registration.listing.campaign.id, name: registration.listing.campaign.name }
          : null,
      },
      store: registration.store,
      user: {
        id: registration.user.id,
        email: registration.user.email,
        name: registration.user.profile?.displayName ?? registration.user.email,
      },
      approvedAt: registration.approvedAt,
      rejectedAt: registration.rejectedAt,
      rejectionReason: registration.rejectionReason,
      signedAt: registration.signedAt,
      depositPaidAt: registration.depositPaidAt,
      activatedAt: registration.activatedAt,
      cancelledAt: registration.cancelledAt,
      cancelReason: registration.cancelReason,
      quantityReleasedAt: registration.quantityReleasedAt,
      canSign: owner && registration.status === 'PENDING_SIGN',
      canDeposit:
        owner &&
        registration.status === 'PENDING_DEPOSIT' &&
        registration.depositRequired &&
        registration.depositAmount.gt(0),
      canCancel:
        owner && ['REGISTERED', 'PENDING_SIGN', 'PENDING_DEPOSIT'].includes(registration.status),
      createdAt: registration.createdAt,
      updatedAt: registration.updatedAt,
    };
  }

  private async releaseQuantity(
    tx: Prisma.TransactionClient,
    registration: { id: string; listingId: string; quantity: number; status: string },
    now: Date,
  ): Promise<boolean> {
    if (!holdsRetailQuantity(registration.status)) return false;
    const released = await tx.retailRegistration.updateMany({
      where: { id: registration.id, quantityReleasedAt: null },
      data: { quantityReleasedAt: now },
    });
    if (released.count === 0) return false;
    await tx.resaleListing.update({
      where: { id: registration.listingId },
      data: { quantityRemaining: { increment: registration.quantity } },
    });
    return true;
  }

  private async expirePayments(
    tx: Prisma.TransactionClient,
    registrationId: string,
    now: Date,
  ): Promise<void> {
    await tx.payment.updateMany({
      where: {
        purposeType: 'retail_registration',
        purposeId: registrationId,
        status: { in: ACTIVE_PAYMENT_STATUSES },
      },
      data: { status: 'EXPIRED', expiredAt: now },
    });
  }

  private async assertNoDepositMoney(registrationId: string): Promise<void> {
    const payment = await this.prisma.payment.findFirst({
      where: {
        purposeType: 'retail_registration',
        purposeId: registrationId,
        status: { in: DEPOSIT_BLOCKING_STATUSES },
      },
      select: { id: true, status: true },
    });
    if (payment) {
      throw this.conflict(
        'DEPOSIT_IN_PROGRESS',
        'Đăng ký đã phát sinh đặt cọc; cần xử lý khoản đặt cọc trước khi hủy/từ chối.',
      );
    }
  }

  private async assertProofFile(
    actor: AccessPayload,
    input: RetailDepositInput,
  ): Promise<{
    sha256: string;
    mime: string;
    sizeBytes: number;
    width: number | null;
    height: number | null;
  }> {
    const file = await this.prisma.fileObject.findUnique({
      where: { id: input.fileObjectId },
      select: {
        ownerId: true,
        status: true,
        scanStatus: true,
        sha256: true,
        detectedMime: true,
        declaredMime: true,
        sizeBytes: true,
        width: true,
        height: true,
      },
    });
    if (!file) throw new NotFoundException('Tệp minh chứng không tồn tại.');
    if (file.ownerId !== actor.sub) {
      throw new ForbiddenException('Bạn chỉ được dùng tệp do mình tải lên.');
    }
    if (file.status !== 'READY' || file.scanStatus === 'INFECTED') {
      throw this.conflict('FILE_NOT_READY', 'Tệp minh chứng chưa sẵn sàng hoặc không an toàn.');
    }
    if (!file.sha256) {
      throw this.conflict('PROOF_FILE_UNHASHED', 'Tệp minh chứng thiếu mã băm để chống trùng.');
    }
    const [usedImage, usedProofFile] = await Promise.all([
      this.prisma.paymentProof.findFirst({
        where: { sha256: file.sha256 },
        select: { id: true },
      }),
      this.prisma.paymentProofFile.findFirst({
        where: { sha256: file.sha256 },
        select: { id: true },
      }),
    ]);
    if (usedImage || usedProofFile) {
      throw this.conflict(
        'DUPLICATE_PROOF_IMAGE',
        'Ảnh minh chứng này đã được dùng cho giao dịch khác.',
      );
    }
    if (input.transactionRef) {
      const [claimedRef, usedRef] = await Promise.all([
        this.prisma.paymentProofRef.findUnique({
          where: { transactionRef: input.transactionRef },
          select: { paymentId: true },
        }),
        this.prisma.paymentProof.findFirst({
          where: { transactionRef: input.transactionRef },
          select: { id: true },
        }),
      ]);
      if (claimedRef || usedRef) {
        throw this.conflict(
          'DUPLICATE_TRANSACTION_REF',
          'Mã giao dịch đã được dùng cho giao dịch khác.',
        );
      }
    }
    return {
      sha256: file.sha256,
      mime: file.detectedMime ?? file.declaredMime,
      sizeBytes: file.sizeBytes,
      width: file.width,
      height: file.height,
    };
  }

  private async templateVars(registration: RegistrationWithRelations): Promise<ContractVariables> {
    const retailerName = registration.user.profile?.displayName ?? registration.user.email;
    const product = registration.listing.product;
    const quantity = registration.quantity;
    const salePrice = this.toNumber(registration.salePrice);
    const unitShare = this.toNumber(registration.retailerShareAmount);
    const depositAmount = this.toNumber(registration.depositAmount);
    const depositClause = registration.depositRequired
      ? `Bên B đặt cọc ${formatVnd(depositAmount)} ${registration.currency} cho ${quantity} đơn vị hàng nhận bán. Khoản đặt cọc được xử lý theo quy định của CVC khi đăng ký chấm dứt hoặc hàng bị hư hỏng do lỗi của Bên B.`
      : 'Đăng ký này không yêu cầu đặt cọc.';
    const reconciliationDays = await this.settings.get<number>('retail.reconciliationDays');
    return {
      signedDate: formatDateVn(new Date()),
      retailerId: registration.userId,
      retailerName,
      retailerTaxId: registration.user.profile?.taxId ?? '',
      listingTitle: registration.listing.title ?? product.name,
      productName: product.name,
      productSku: product.sku,
      storeName: registration.store.name,
      quantity,
      salePrice: formatVnd(salePrice),
      unitRetailerShare: formatVnd(unitShare),
      totalRetailerShare: formatVnd(unitShare * quantity),
      reconciliationDays: reconciliationDays && reconciliationDays > 0 ? reconciliationDays : 30,
      riskWarning: DEFAULT_RISK_WARNING,
      currency: registration.currency,
      depositClause,
      depositAmount: formatVnd(depositAmount),
      depositRatePercent: (this.toNumber(registration.depositRate) * 100)
        .toFixed(2)
        .replace(/\.00$/, ''),
      returnAfterDays: registration.listing.campaign?.returnAfterDays ?? null,
      returnBonusPercent: registration.listing.campaign
        ? (this.toNumber(registration.listing.campaign.returnBonusRate) * 100)
            .toFixed(2)
            .replace(/\.00$/, '')
        : null,
    };
  }

  private async loadTemplate() {
    const template = await this.prisma.contractTemplate.findFirst({
      where: { type: ContractType.RETAIL, isActive: true },
      orderBy: { version: 'desc' },
    });
    if (!template) {
      throw this.conflict(
        'RETAIL_TEMPLATE_MISSING',
        'Chưa có mẫu thỏa thuận nhận bán; liên hệ admin (P5.4).',
      );
    }
    return template;
  }

  private async proofDueDays(): Promise<number> {
    const days = await this.settings.get<number>('payments.proofDueDays');
    return days && days > 0 ? days : 3;
  }

  private async lockListing(tx: Prisma.TransactionClient, listingId: string): Promise<void> {
    await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM resale_listings WHERE id = ${listingId} AND deletedAt IS NULL FOR UPDATE
    `;
  }

  private async uniqueRegistrationNo(tx?: Prisma.TransactionClient): Promise<string> {
    const client = tx ?? this.prisma;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const code = `CVC-RR-${hex(5)}`;
      const exists = await client.retailRegistration.findUnique({
        where: { registrationNo: code },
        select: { id: true },
      });
      if (!exists) return code;
    }
    throw this.conflict('REFERENCE_GENERATION_FAILED', 'Không tạo được mã đăng ký, thử lại.');
  }

  private async uniqueReference(tx?: Prisma.TransactionClient): Promise<string> {
    const client = tx ?? this.prisma;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const code = `RTL${hex(6)}`;
      const exists = await client.payment.findUnique({
        where: { referenceCode: code },
        select: { id: true },
      });
      if (!exists) return code;
    }
    throw this.conflict('REFERENCE_GENERATION_FAILED', 'Không tạo được mã tham chiếu, thử lại.');
  }

  private async uniqueValue(
    field: 'paymentNo',
    make: () => string,
    tx?: Prisma.TransactionClient,
  ): Promise<string> {
    const client = tx ?? this.prisma;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const value = make();
      const exists = await client.payment.findUnique({
        where: { [field]: value } as Prisma.PaymentWhereUniqueInput,
        select: { id: true },
      });
      if (!exists) return value;
    }
    throw this.conflict('REFERENCE_GENERATION_FAILED', 'Không tạo được mã thanh toán, thử lại.');
  }

  private paymentView(payment: PaymentWithRelations) {
    const accountNo = this.receivingAccounts.decryptAccountNoSafe(
      payment.receivingAccount.accountNoEnc,
    );
    const bankBin =
      payment.receivingAccount.bankBin ??
      resolveBankBin({
        bankCode: payment.receivingAccount.bankCode,
        bankName: payment.receivingAccount.bankName,
      });
    const qrResult = this.vietQr.buildForPayment(payment);
    const isExpired =
      payment.status === 'EXPIRED' ||
      (payment.status === 'AWAITING_PROOF' &&
        Boolean(payment.dueAt && payment.dueAt.getTime() < Date.now()));
    return {
      id: payment.id,
      paymentNo: payment.paymentNo,
      referenceCode: payment.referenceCode,
      transferContent: payment.referenceCode,
      amount: payment.amount.toString(),
      requestedAmount: payment.requestedAmount?.toString() ?? null,
      currency: payment.currency,
      status: payment.status,
      statusLabel: PAYMENT_STATUS_LABELS[payment.status] ?? payment.status,
      isExpired,
      requiresProof: true,
      hasProof: payment.proofs.length > 0,
      canMarkPaid: false,
      dueAt: payment.dueAt,
      proofSubmittedAt: payment.proofSubmittedAt,
      receivingAccount: {
        bankName: payment.receivingAccount.bankName,
        holderName: payment.receivingAccount.holderName,
        accountNo,
        accountNoLast4: payment.receivingAccount.accountNoLast4,
        accountNoMasked: `****${payment.receivingAccount.accountNoLast4}`,
        bankCode: payment.receivingAccount.bankCode,
        bankBin,
      },
      transferInstructions: {
        bankName: payment.receivingAccount.bankName,
        bankCode: payment.receivingAccount.bankCode,
        bankBin,
        holderName: payment.receivingAccount.holderName,
        accountNo,
        accountNoMasked: `****${payment.receivingAccount.accountNoLast4}`,
        amount: (payment.requestedAmount ?? payment.amount).toString(),
        currency: payment.currency,
        transferContent: payment.referenceCode,
        warning: RECEIVING_ACCOUNT_WARNING,
        officialSourceOnly: true,
        expired: isExpired,
      },
      vietQr: qrResult.qr,
      proofs: payment.proofs.map((proof) => ({
        id: proof.id,
        fileObjectId: proof.fileObjectId,
        amount: proof.amount?.toString() ?? null,
        transactionRef: proof.transactionRef,
        senderBank: proof.senderBank,
        transferredAt: proof.transferredAt,
        createdAt: proof.createdAt,
      })),
    };
  }

  private async notifyAdmins(event: string, data: Record<string, unknown>): Promise<void> {
    const groups =
      event === 'retail.deposit_submitted'
        ? ['admin_finance', 'admin_super']
        : ['admin_ops', 'admin_super'];
    let rows = await this.prisma.userRole.findMany({
      where: { role: { in: groups } },
      select: { userId: true },
    });
    if (rows.length === 0) {
      rows = await this.prisma.userRole.findMany({
        where: { role: 'admin' },
        select: { userId: true },
      });
    }
    for (const userId of new Set(rows.map((row) => row.userId))) {
      await this.notifications.emit(event, userId, data);
    }
  }

  private toNumber(value: Prisma.Decimal | number | null | undefined): number {
    if (value === null || value === undefined) return 0;
    return value instanceof Prisma.Decimal ? value.toNumber() : value;
  }

  private conflict(
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ): ConflictException {
    return new ConflictException({ code, message, ...(details ? { details } : {}) });
  }
}

function hex(bytes: number): string {
  return randomBytes(bytes).toString('hex').toUpperCase();
}
