import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  type Contract,
  type ContractParty,
  type ContractStatus,
  ContractType as PrismaContractType,
  Prisma,
} from '@prisma/client';

import { AuditService } from '../common/audit/audit.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { ErrorCode } from '../common/errors/error-codes';
import { S3Service } from '../common/storage/s3.service';
import { decryptAesGcm } from '../common/utils/encryption';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { QueueService } from '../queue/queue.service';
import { SystemSettingsService } from '../settings/system-settings.service';
import {
  CONTRACT_PROVIDER,
  type ContractProvider,
  type ContractSubmitInput,
  type ProviderCustomer,
  type ProviderPartner,
} from './contract-provider.types';
import type {
  CancelContractInput,
  ListContractsQueryInput,
  ListProviderEventsQueryInput,
  SendContractInput,
  SignedFileInput,
  StartSigningInput,
  UpdatePartyInput,
} from './contracts.dto';
import {
  isTerminalContractStatus,
  mapNotificationToContractStatus,
  normalizeProviderContractStatus,
  VcontractApiError,
} from './vcontract-codec';

const CONTRACT_INCLUDE = {
  template: { select: { id: true, type: true, version: true, title: true } },
  parties: { orderBy: { signOrder: 'asc' } },
  signatures: true,
  signedFile: {
    select: {
      id: true,
      bucket: true,
      s3Key: true,
      declaredMime: true,
      detectedMime: true,
      sizeBytes: true,
      status: true,
      scanStatus: true,
      sha256: true,
    },
  },
} satisfies Prisma.ContractInclude;

const ADMIN_ROLES = ['admin', 'admin_super', 'admin_finance', 'admin_ops', 'admin_support'];

interface MappedParty {
  customer: ProviderCustomer;
  partner: ProviderPartner;
}

interface PartyUpdate {
  partyId: string;
  documentNumber: string;
  partyType: string;
}

// P5.3 — contract adapter orchestration. The service owns DB state and maps
// rows into the provider-neutral payload; `manual` and `vcontract` drivers are
// interchangeable. Callbacks are stored raw first and applied idempotently.
@Injectable()
export class ContractsService {
  private readonly logger = new Logger(ContractsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly s3: S3Service,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly settings: SystemSettingsService,
    private readonly queues: QueueService,
    @Inject(CONTRACT_PROVIDER) private readonly provider: ContractProvider,
  ) {}

  get driver(): string {
    return this.provider.driver;
  }

  // ---- reads --------------------------------------------------------------

  async list(actor: AccessPayload, query: ListContractsQueryInput) {
    const where: Prisma.ContractWhereInput = {
      status: query.status,
      ownerType: query.ownerType,
      ownerId: query.ownerId,
    };
    if (!this.isStaff(actor)) {
      where.parties = { some: { userId: actor.sub } };
    }
    const [items, total] = await Promise.all([
      this.prisma.contract.findMany({
        where,
        include: CONTRACT_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.contract.count({ where }),
    ]);
    return {
      items: items.map((contract) => this.contractView(contract, actor)),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async detail(actor: AccessPayload, contractId: string) {
    const contract = await this.loadContract(contractId);
    this.assertCanView(actor, contract);
    return this.contractView(contract, actor);
  }

  async documentUrl(actor: AccessPayload, contractId: string) {
    const contract = await this.loadContract(contractId);
    this.assertCanView(actor, contract);
    if (!contract.documentFileKey) {
      throw this.badRequest('CONTRACT_DOCUMENT_MISSING', 'Hợp đồng chưa có file PDF gốc.');
    }
    const url = await this.s3.presignGet(this.s3.privateBucket, contract.documentFileKey);
    return { url, expiresIn: 300 };
  }

  async signedFileUrl(actor: AccessPayload, contractId: string) {
    const contract = await this.loadContract(contractId);
    this.assertCanView(actor, contract);
    const file = contract.signedFile;
    if (!file) {
      throw this.badRequest('CONTRACT_SIGNED_FILE_MISSING', 'Chưa có bản hợp đồng đã ký.');
    }
    if (file.status !== 'READY') {
      throw this.badRequest('CONTRACT_SIGNED_FILE_NOT_READY', 'Bản ký chưa sẵn sàng để tải.');
    }
    if (actor.role !== 'admin' && ['PENDING', 'NOT_SCANNED', 'ERROR'].includes(file.scanStatus)) {
      throw new ForbiddenException({
        code: ErrorCode.Forbidden,
        message: 'Bản ký đang được kiểm tra an toàn, vui lòng đợi.',
      });
    }
    if (file.scanStatus === 'INFECTED') {
      throw new ForbiddenException({
        code: ErrorCode.Forbidden,
        message: 'Bản ký không vượt qua kiểm tra an toàn.',
      });
    }
    const url = await this.s3.presignGet(file.bucket, file.s3Key);
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'contract.signed_downloaded',
      entityType: 'contract',
      entityId: contractId,
    });
    return { url, expiresIn: 300 };
  }

  // ---- document + send ----------------------------------------------------

  async attachDocument(actor: AccessPayload, contractId: string, input: SendContractInput) {
    const contract = await this.loadContract(contractId);
    this.assertCanManage(actor, contract);
    if (contract.status !== 'DRAFT') {
      throw this.conflict(
        'CONTRACT_NOT_DRAFT',
        'Chỉ gắn file cho hợp đồng đang ở trạng thái nháp.',
      );
    }
    const file = await this.resolvePdf(input);
    await this.prisma.contract.update({
      where: { id: contract.id },
      data: { documentFileKey: file.key, documentFileHash: file.hash },
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'contract.document_attached',
      entityType: 'contract',
      entityId: contract.id,
      after: { key: file.key, hash: file.hash, sizeBytes: file.size },
    });
    return this.detail(actor, contract.id);
  }

  async send(actor: AccessPayload, contractId: string, input: SendContractInput) {
    const contract = await this.loadContract(contractId);
    this.assertCanManage(actor, contract);
    if (contract.status !== 'DRAFT') {
      throw this.conflict('CONTRACT_NOT_DRAFT', 'Chỉ gửi hợp đồng đang ở trạng thái nháp.');
    }
    if (!this.provider.isConfigured()) {
      throw this.badRequest(
        'CONTRACT_PROVIDER_NOT_CONFIGURED',
        `Driver ${this.provider.driver} chưa được cấu hình đầy đủ (xem docs/integrations/vcontract.md).`,
      );
    }

    let document = null as { key: string; hash: string; size: number } | null;
    if (input.documentFileId || input.pdfBase64) {
      document = await this.resolvePdf(input);
    } else if (contract.documentFileKey) {
      document = {
        key: contract.documentFileKey,
        hash: contract.documentFileHash ?? '',
        size: 0,
      };
    }
    if (!document) {
      throw this.badRequest(
        'CONTRACT_DOCUMENT_MISSING',
        'Cần gắn file PDF hợp đồng trước khi gửi.',
      );
    }

    const contractCode = await this.uniqueContractCode(contract);
    const requestCode = uniqueCode('REQ', 30);
    const signExpiryDays = await this.settings.get<number>('contracts.signExpiryDays');
    const now = new Date();

    let submitResult: { requestCode: string; contractCode: string } | null = null;
    if (this.provider.driver === 'vcontract') {
      const pdf = await this.s3.getObjectBuffer(this.s3.privateBucket, document.key);
      if (pdf.length === 0) {
        throw this.badRequest('CONTRACT_DOCUMENT_MISSING', 'Không đọc được file PDF hợp đồng.');
      }
      if (pdf.length > 10 * 1024 * 1024) {
        throw this.badRequest('CONTRACT_FILE_TOO_LARGE', 'File hợp đồng vượt quá 10MB.');
      }
      const mapping = await this.buildProviderMapping(contract);
      await this.persistPartyMapping(mapping.partyUpdates);
      const creatorInfo = this.creatorInfo();
      const submitInput: ContractSubmitInput = {
        contractId: contract.id,
        contractCode,
        requestCode,
        contractType: contract.template.type,
        contractTypeCode: this.contractTypeCode(contract.template.type),
        contractName: contract.template.title.slice(0, 100),
        pdf,
        pdfFileName: `${contractCode}.pdf`,
        creatorInfo,
        customers: mapping.customers,
        partners: mapping.partners.map(({ partyId: _partyId, ...partner }) => partner),
        autoStart: input.autoStart,
        isConfirmMOIT: true,
      };
      try {
        submitResult = await this.provider.submit(submitInput);
      } catch (error) {
        this.raiseProviderError(error);
      }
    } else {
      try {
        submitResult = await this.provider.submit({
          contractId: contract.id,
          contractCode,
          requestCode,
          contractType: contract.template.type,
          contractTypeCode: '',
          contractName: contract.template.title,
          pdf: Buffer.alloc(0),
          pdfFileName: `${contractCode}.pdf`,
          creatorInfo: {},
          customers: [],
          partners: [],
          autoStart: false,
          isConfirmMOIT: true,
        });
      } catch (error) {
        this.raiseProviderError(error);
      }
    }

    const updated = await this.prisma.contract.update({
      where: { id: contract.id },
      data: {
        provider: this.provider.driver,
        providerRequestCode: submitResult?.requestCode ?? requestCode,
        providerContractCode: submitResult?.contractCode ?? contractCode,
        providerRef: submitResult?.contractCode ?? contractCode,
        providerStatus: this.provider.driver === 'manual' ? 'MANUAL' : 'PROCESSING',
        status: 'PENDING_SIGNATURE',
        sentAt: now,
        expiresAt: new Date(now.getTime() + signExpiryDays * 86_400_000),
        documentFileKey: document.key,
        documentFileHash: document.hash || contract.documentFileHash,
        providerPayload: submitResult
          ? (submitResult as unknown as Prisma.InputJsonValue)
          : Prisma.JsonNull,
        lastSyncedAt: now,
      },
      include: CONTRACT_INCLUDE,
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'contract.sent',
      entityType: 'contract',
      entityId: contract.id,
      before: { status: contract.status },
      after: { status: updated.status, provider: updated.provider, contractCode },
    });
    await this.notifyParties(contract, 'contract.sent', {
      contractId: contract.id,
      contractName: contract.template.title,
      contractCode,
      driver: this.provider.driver,
    });
    return this.contractView(updated, actor);
  }

  async startSigning(actor: AccessPayload, contractId: string, _input: StartSigningInput) {
    const contract = await this.loadContract(contractId);
    this.assertCanManage(actor, contract);
    if (!contract.providerRequestCode || !contract.providerContractCode) {
      throw this.conflict('CONTRACT_NOT_SENT', 'Hợp đồng chưa được gửi cho nhà cung cấp.');
    }
    if (isTerminalContractStatus(contract.status)) {
      throw this.conflict('CONTRACT_TERMINAL', 'Hợp đồng đã kết thúc.');
    }
    try {
      await this.provider.startSigning({
        requestCode: contract.providerRequestCode,
        contractCode: contract.providerContractCode,
      });
    } catch (error) {
      this.raiseProviderError(error);
    }
    const updated = await this.prisma.contract.update({
      where: { id: contract.id },
      data: { status: 'PENDING_SIGNATURE', sentAt: contract.sentAt ?? new Date() },
      include: CONTRACT_INCLUDE,
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'contract.signing_started',
      entityType: 'contract',
      entityId: contract.id,
    });
    return this.contractView(updated, actor);
  }

  async signLink(actor: AccessPayload, contractId: string, partyId?: string) {
    const contract = await this.loadContract(contractId);
    this.assertCanView(actor, contract);
    if (!contract.providerRequestCode || !contract.providerContractCode) {
      throw this.conflict('CONTRACT_NOT_SENT', 'Hợp đồng chưa được gửi cho nhà cung cấp.');
    }
    const party = this.pickSigningParty(contract, actor, partyId);
    if (this.provider.driver === 'manual') {
      const link = await this.provider.getSignLink({
        requestCode: contract.providerRequestCode,
        contractCode: contract.providerContractCode,
        documentNumber: party.documentNumber ?? '',
      });
      return { driver: 'manual', instruction: link.instruction };
    }
    try {
      const link = await this.provider.getSignLink({
        requestCode: contract.providerRequestCode,
        contractCode: contract.providerContractCode,
        documentNumber: party.documentNumber ?? '',
      });
      return { driver: 'vcontract', url: link.url, instruction: link.instruction };
    } catch (error) {
      this.raiseProviderError(error);
    }
  }

  // ---- manual signed copy + confirmation ---------------------------------

  async attachSignedFile(actor: AccessPayload, contractId: string, input: SignedFileInput) {
    const contract = await this.loadContract(contractId);
    this.assertCanManage(actor, contract);
    if (isTerminalContractStatus(contract.status)) {
      throw this.conflict('CONTRACT_TERMINAL', 'Hợp đồng đã kết thúc, không thay bản ký.');
    }
    const file = await this.prisma.fileObject.findUnique({ where: { id: input.fileId } });
    if (!file || file.status !== 'READY') {
      throw this.badRequest(
        'CONTRACT_SIGNED_FILE_INVALID',
        'File bản ký không tồn tại hoặc chưa sẵn sàng.',
      );
    }
    const mime = (file.detectedMime ?? file.declaredMime).toLowerCase();
    if (!['application/pdf', 'application/zip', 'application/x-zip-compressed'].includes(mime)) {
      throw this.badRequest('CONTRACT_SIGNED_FILE_TYPE', 'Bản ký phải là PDF hoặc ZIP.');
    }
    const hash =
      file.sha256 ??
      createHash('sha256')
        .update(await this.s3.getObjectBuffer(file.bucket, file.s3Key))
        .digest('hex');
    const updated = await this.prisma.contract.update({
      where: { id: contract.id },
      data: { signedFileObjectId: file.id, fileHash: hash },
      include: CONTRACT_INCLUDE,
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'contract.signed_file_attached',
      entityType: 'contract',
      entityId: contract.id,
      after: { fileId: file.id, fileHash: hash, note: input.note },
    });
    return this.refreshManualCompletion(updated, actor);
  }

  async confirmParty(actor: AccessPayload, contractId: string, partyId: string, note?: string) {
    const contract = await this.loadContract(contractId);
    this.assertCanManage(actor, contract);
    if (isTerminalContractStatus(contract.status)) {
      throw this.conflict('CONTRACT_TERMINAL', 'Hợp đồng đã kết thúc.');
    }
    const party = contract.parties.find((row) => row.id === partyId);
    if (!party)
      throw new NotFoundException({ code: ErrorCode.NotFound, message: 'Không tìm thấy bên ký.' });

    const threshold = await this.settings.get<number>('contracts.dualConfirmThreshold');
    const dual = new Prisma.Decimal(contract.valueAmount).gte(threshold);
    const now = new Date();
    let firstBy = party.confirmedBy;
    let firstAt = party.confirmedAt;
    let secondBy = party.secondConfirmedBy;
    let secondAt = party.secondConfirmedAt;

    if (!firstBy) {
      firstBy = actor.sub;
      firstAt = now;
    } else if (dual && !secondBy) {
      if (firstBy === actor.sub) {
        throw new ConflictException({
          code: 'CONTRACT_SECOND_APPROVER_REQUIRED',
          message: 'Hợp đồng giá trị lớn cần người thứ hai xác nhận (khác người đầu tiên).',
        });
      }
      secondBy = actor.sub;
      secondAt = now;
    } else {
      // Idempotent replay by the same (or an already recorded) approver.
      return this.detail(actor, contract.id);
    }

    const satisfied = Boolean(firstBy && (!dual || secondBy));
    await this.prisma.$transaction(async (tx) => {
      await tx.contractParty.update({
        where: { id: party.id },
        data: {
          confirmedBy: firstBy,
          confirmedAt: firstAt,
          secondConfirmedBy: secondBy,
          secondConfirmedAt: secondAt,
          signStatus: satisfied ? 'SIGNED' : 'PENDING',
        },
      });
      if (satisfied) {
        await tx.contractSignature.upsert({
          where: { contractId_partyId: { contractId: contract.id, partyId: party.id } },
          create: {
            contractId: contract.id,
            partyId: party.id,
            method: 'MANUAL',
            signedByUserId: actor.sub,
            signedAt: now,
            providerRef: 'manual-confirm',
          },
          update: {},
        });
      }
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: satisfied ? 'contract.party_confirmed' : 'contract.party_first_confirmed',
      entityType: 'contract_party',
      entityId: party.id,
      after: { contractId: contract.id, note, dual },
    });
    const reloaded = await this.loadContract(contract.id);
    const result = await this.refreshManualCompletion(reloaded, actor);
    if (satisfied && party.userId) {
      await this.notifications.emit('contract.party_confirmed', party.userId, {
        contractId: contract.id,
        contractName: contract.template.title,
      });
    }
    return result;
  }

  async reject(actor: AccessPayload, contractId: string, reason: string) {
    const contract = await this.loadContract(contractId);
    this.assertCanManage(actor, contract);
    if (isTerminalContractStatus(contract.status)) {
      throw this.conflict('CONTRACT_TERMINAL', 'Hợp đồng đã kết thúc.');
    }
    const updated = await this.prisma.contract.update({
      where: { id: contract.id },
      data: { status: 'DECLINED', declinedReason: reason },
      include: CONTRACT_INCLUDE,
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'contract.declined',
      entityType: 'contract',
      entityId: contract.id,
      after: { reason },
    });
    await this.notifyParties(contract, 'contract.rejected', {
      contractId: contract.id,
      contractName: contract.template.title,
      reason,
    });
    return this.contractView(updated, actor);
  }

  async updateParty(
    actor: AccessPayload,
    contractId: string,
    partyId: string,
    input: UpdatePartyInput,
  ) {
    const contract = await this.loadContract(contractId);
    this.assertCanManage(actor, contract);
    const party = contract.parties.find((row) => row.id === partyId);
    if (!party)
      throw new NotFoundException({ code: ErrorCode.NotFound, message: 'Không tìm thấy bên ký.' });
    if (input.documentNumber) {
      const duplicate = await this.prisma.contractParty.findFirst({
        where: {
          contractId,
          documentNumber: input.documentNumber,
          id: { not: partyId },
        },
        select: { id: true },
      });
      if (duplicate) {
        throw this.conflict(
          'CONTRACT_DUPLICATE_DOCUMENT',
          'Số giấy tờ/MST đã dùng cho bên khác trong cùng hợp đồng.',
        );
      }
    }
    await this.prisma.contractParty.update({
      where: { id: partyId },
      data: {
        displayName: input.displayName,
        partyType: input.partyType,
        documentNumber: input.documentNumber,
        contactAddress: input.contactAddress,
        contactPhone: input.contactPhone,
        contactEmail: input.contactEmail,
        identityIssuedAt: input.identityIssuedAt,
        identityIssuedPlace: input.identityIssuedPlace,
        taxCode: input.taxCode,
        signOrder: input.signOrder,
        signFree: input.signFree,
        signerUsername: input.signerUsername,
      },
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'contract.party_updated',
      entityType: 'contract_party',
      entityId: partyId,
      after: input,
    });
    return this.detail(actor, contractId);
  }

  async cancel(actor: AccessPayload, contractId: string, input: CancelContractInput) {
    const contract = await this.loadContract(contractId);
    this.assertCanManage(actor, contract);
    if (isTerminalContractStatus(contract.status)) {
      throw this.conflict('CONTRACT_TERMINAL', 'Hợp đồng đã kết thúc.');
    }
    if (contract.providerRequestCode && contract.providerContractCode) {
      try {
        await this.provider.cancel({
          requestCode: contract.providerRequestCode,
          contractCode: contract.providerContractCode,
          reason: input.reason,
        });
      } catch (error) {
        // Local cancellation must still win when the provider is unavailable;
        // the reconcile job records the provider state later.
        this.logger.warn(
          { contractId, err: error instanceof Error ? error.message : String(error) },
          'vcontract cancel failed, cancelling locally',
        );
      }
    }
    const updated = await this.prisma.contract.update({
      where: { id: contract.id },
      data: { status: 'CANCELLED', declinedReason: input.reason },
      include: CONTRACT_INCLUDE,
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'contract.cancelled',
      entityType: 'contract',
      entityId: contract.id,
      after: { reason: input.reason },
    });
    await this.notifyParties(contract, 'contract.rejected', {
      contractId: contract.id,
      contractName: contract.template.title,
      reason: input.reason ?? 'Hợp đồng đã bị hủy.',
    });
    return this.contractView(updated, actor);
  }

  async remove(actor: AccessPayload, contractId: string) {
    const contract = await this.loadContract(contractId);
    this.assertCanManage(actor, contract);
    if (contract.status !== 'DRAFT') {
      throw this.conflict('CONTRACT_NOT_DRAFT', 'Chỉ xóa hợp đồng nháp.');
    }
    if (contract.providerRequestCode && contract.providerContractCode) {
      try {
        await this.provider.delete({
          requestCode: contract.providerRequestCode,
          contractCode: contract.providerContractCode,
        });
      } catch (error) {
        this.raiseProviderError(error);
      }
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.contractSignature.deleteMany({ where: { contractId } });
      await tx.contractParty.deleteMany({ where: { contractId } });
      await tx.contractVersion.deleteMany({ where: { contractId } });
      await tx.contract.delete({ where: { id: contractId } });
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'contract.deleted',
      entityType: 'contract',
      entityId: contractId,
      before: { status: contract.status, providerRef: contract.providerRef },
    });
    return { message: 'Đã xóa hợp đồng nháp.' };
  }

  // ---- callbacks + reconciliation ----------------------------------------

  async handleProviderCallback(input: {
    kind: 'request' | 'contract';
    authorization?: string;
    body: unknown;
    ip?: string;
  }) {
    this.verifyCallbackToken(input.authorization);
    const body = input.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw this.badRequest('CALLBACK_INVALID_BODY', 'Nội dung callback không hợp lệ.');
    }
    this.assertFreshCallback(body as Record<string, unknown>);
    const extracted = extractCallbackFields(body as Record<string, unknown>);
    const dedupeKey = [
      'vcontract',
      input.kind,
      extracted.requestCode ?? '-',
      extracted.contractCode ?? '-',
      extracted.notiType ?? '-',
      extracted.notiStatus ?? '-',
      extracted.contractStatus ?? '-',
    ].join(':');

    let event;
    try {
      event = await this.prisma.providerEvent.create({
        data: {
          provider: 'vcontract',
          eventType: input.kind === 'request' ? 'REQUEST_RESULT' : 'CONTRACT_RESULT',
          notiType: extracted.notiType,
          notiStatus: extracted.notiStatus,
          requestCode: extracted.requestCode,
          contractCode: extracted.contractCode,
          dedupeKey,
          payload: body as Prisma.InputJsonValue,
          signatureOk: true,
          ip: input.ip,
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        this.logger.log({ dedupeKey }, 'vcontract duplicate callback ignored');
        return { duplicate: true };
      }
      throw error;
    }

    try {
      await this.processProviderEvent(event.id);
    } catch (error) {
      this.logger.error(
        { eventId: event.id, err: error instanceof Error ? error.message : String(error) },
        'vcontract callback processing failed',
      );
      // Keep the raw event; the reconcile job and retry endpoint can replay it.
      await this.queues
        .enqueueIdempotent(
          'contracts',
          'contract.process-event',
          { eventId: event.id },
          `contract-event-${event.id}`,
          { attempts: 3 },
        )
        .catch(() => undefined);
    }
    return { accepted: true };
  }

  async processProviderEvent(eventId: string) {
    const event = await this.prisma.providerEvent.findUnique({ where: { id: eventId } });
    if (!event) return { ok: false, reason: 'EVENT_NOT_FOUND' };
    if (event.processStatus === 'PROCESSED') return { ok: true, alreadyProcessed: true };

    const body = event.payload as Record<string, unknown>;
    const extracted = extractCallbackFields(body);
    const contract = await this.prisma.contract.findFirst({
      where: {
        provider: 'vcontract',
        OR: [
          ...(event.contractCode ? [{ providerContractCode: event.contractCode }] : []),
          ...(event.requestCode ? [{ providerRequestCode: event.requestCode }] : []),
        ],
      },
      include: CONTRACT_INCLUDE,
    });
    if (!contract) {
      await this.prisma.providerEvent.update({
        where: { id: eventId },
        data: {
          processStatus: 'IGNORED',
          processedAt: new Date(),
          error: 'Không tìm thấy hợp đồng tương ứng.',
        },
      });
      return { ok: false, reason: 'CONTRACT_NOT_FOUND' };
    }

    const notiType = extracted.notiType ?? '';
    const notiStatus = extracted.notiStatus ?? '';
    if (notiType.toUpperCase() === 'ACTION_NOTI') {
      await this.notifyAdmins('contract.needs_action', {
        contractId: contract.id,
        contractName: contract.template.title,
        action: notiStatus,
        contractCode: event.contractCode ?? contract.providerContractCode,
      });
      await this.prisma.contract.update({
        where: { id: contract.id },
        data: {
          providerStatus: `ACTION_NOTI:${notiStatus}`,
          lastSyncedAt: new Date(),
          providerPayload: event.payload as Prisma.InputJsonValue,
        },
      });
      await this.prisma.providerEvent.update({
        where: { id: eventId },
        data: { processStatus: 'PROCESSED', processedAt: new Date() },
      });
      return { ok: true, action: notiStatus };
    }

    const hint =
      mapNotificationToContractStatus(notiType, notiStatus) ??
      statusFromProviderResult(extracted.contractStatus);
    await this.applyStatus(contract.id, {
      status: hint,
      providerStatus: extracted.contractStatus ?? `${notiType}:${notiStatus}`,
      raw: event.payload,
      reason: extracted.message,
      source: 'callback',
    });
    await this.prisma.providerEvent.update({
      where: { id: eventId },
      data: { processStatus: 'PROCESSED', processedAt: new Date() },
    });
    return { ok: true, status: hint };
  }

  async retryProviderEvent(actor: AccessPayload, eventId: string) {
    await this.processProviderEvent(eventId);
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'contract.provider_event_retried',
      entityType: 'provider_event',
      entityId: eventId,
    });
    const event = await this.prisma.providerEvent.findUnique({ where: { id: eventId } });
    return event;
  }

  async listProviderEvents(query: ListProviderEventsQueryInput) {
    const where: Prisma.ProviderEventWhereInput = {
      processStatus: query.processStatus,
      contractCode: query.contractCode,
    };
    const [items, total] = await Promise.all([
      this.prisma.providerEvent.findMany({
        where,
        orderBy: { receivedAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.providerEvent.count({ where }),
    ]);
    return { items, total, page: query.page, limit: query.limit };
  }

  // Periodic safety net: vContract only retries a callback three times.
  async reconcilePending() {
    if (this.provider.driver !== 'vcontract') {
      return { checked: 0, updated: 0, driver: 'manual' };
    }
    const batchSize = await this.settings.get<number>('contracts.reconcileBatchSize');
    const staleBefore = new Date(Date.now() - 5 * 60_000);
    const candidates = await this.prisma.contract.findMany({
      where: {
        provider: 'vcontract',
        providerRequestCode: { not: null },
        providerContractCode: { not: null },
        status: { in: ['PENDING_SIGNATURE', 'PARTIALLY_SIGNED'] },
        OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lt: staleBefore } }],
      },
      orderBy: { updatedAt: 'asc' },
      take: batchSize,
    });

    let updated = 0;
    for (const contract of candidates) {
      try {
        const result = await this.provider.getStatus({
          requestCode: contract.providerRequestCode as string,
          contractCode: contract.providerContractCode as string,
        });
        const hint = statusFromProviderStatus(result.status);
        await this.applyStatus(contract.id, {
          status: hint,
          providerStatus: result.providerStatus ?? result.status,
          raw: result.raw,
          source: 'reconcile',
        });
        updated += 1;
      } catch (error) {
        this.logger.warn(
          {
            contractId: contract.id,
            err: error instanceof Error ? error.message : String(error),
          },
          'vcontract reconcile failed for contract',
        );
      }
    }
    return { checked: candidates.length, updated, driver: 'vcontract' };
  }

  // Called by the queue after MOIT_DONE / a successful reconcile.
  async syncSignedFile(contractId: string) {
    const contract = await this.loadContract(contractId);
    if (!contract.providerRequestCode || !contract.providerContractCode) {
      throw this.conflict('CONTRACT_NOT_SENT', 'Hợp đồng chưa có mã tham chiếu nhà cung cấp.');
    }
    if (contract.provider !== 'vcontract') return { skipped: true, driver: contract.provider };
    const file = await this.provider.downloadSigned({
      requestCode: contract.providerRequestCode,
      contractCode: contract.providerContractCode,
    });
    if (!file) return { skipped: true, reason: 'NO_FILE' };
    const hash = createHash('sha256').update(file.buffer).digest('hex');
    const s3Key = `contracts/${contract.id}/signed-${randomBytes(6).toString('hex')}`;
    await this.s3.uploadObject(this.s3.privateBucket, s3Key, file.buffer, file.mime);
    const fileObject = await this.prisma.fileObject.create({
      data: {
        ownerType: 'contract',
        ownerId: contract.id,
        bucket: this.s3.privateBucket,
        s3Key,
        purpose: 'contract_signed',
        declaredMime: file.mime,
        detectedMime: file.mime,
        sizeBytes: file.buffer.length,
        status: 'READY',
        scanStatus: 'PENDING',
        sha256: hash,
      },
    });
    await this.prisma.contract.update({
      where: { id: contract.id },
      data: { signedFileObjectId: fileObject.id, fileHash: hash },
    });
    await this.queues.enqueueIdempotent(
      'files',
      'file.post-process',
      { fileId: fileObject.id },
      `file-post-${fileObject.id}`,
    );
    await this.audit.log({
      actorId: 'system',
      actorRole: 'system',
      action: 'contract.signed_file_stored',
      entityType: 'contract',
      entityId: contract.id,
      after: { fileId: fileObject.id, fileHash: hash, sizeBytes: file.buffer.length },
    });
    return { stored: true, fileId: fileObject.id, sizeBytes: file.buffer.length };
  }

  // ---- internals ----------------------------------------------------------

  private async applyStatus(
    contractId: string,
    input: {
      status: ContractStatus | null;
      providerStatus?: string | null;
      raw?: unknown;
      reason?: string;
      source: 'callback' | 'reconcile';
    },
  ): Promise<void> {
    const contract = await this.loadContract(contractId);
    const next = input.status;
    if (next && isTerminalContractStatus(contract.status) && contract.status !== next) {
      // Never let a late/replayed callback reopen a finished contract.
      await this.prisma.contract.update({
        where: { id: contractId },
        data: {
          lastSyncedAt: new Date(),
          providerStatus: input.providerStatus ?? contract.providerStatus,
        },
      });
      return;
    }
    if (next && next !== contract.status) {
      await this.prisma.contract.update({
        where: { id: contractId },
        data: {
          status: next,
          providerStatus: input.providerStatus ?? contract.providerStatus,
          providerPayload: toJson(input.raw),
          lastSyncedAt: new Date(),
          signedAt: next === 'SIGNED' ? (contract.signedAt ?? new Date()) : contract.signedAt,
          declinedReason:
            next === 'DECLINED' || next === 'REJECTED'
              ? (input.reason?.slice(0, 500) ?? contract.declinedReason)
              : contract.declinedReason,
        },
      });
      await this.audit.log({
        actorId: 'system',
        actorRole: 'system',
        action: 'contract.provider_status',
        entityType: 'contract',
        entityId: contractId,
        before: { status: contract.status },
        after: { status: next, providerStatus: input.providerStatus, source: input.source },
      });
      if (next === 'SIGNED') {
        await this.notifyParties(contract, 'contract.signed', {
          contractId: contract.id,
          contractName: contract.template.title,
        });
        await this.notifyAdmins('contract.signed', {
          contractId: contract.id,
          contractName: contract.template.title,
        });
        if (contract.provider === 'vcontract') {
          await this.queues
            .enqueueIdempotent(
              'contracts',
              'contract.download-signed',
              { contractId: contract.id },
              `contract-signed-${contract.id}`,
            )
            .catch(() => undefined);
        }
      } else if (next === 'PARTIALLY_SIGNED') {
        await this.notifyAdmins('contract.party_signed', {
          contractId: contract.id,
          contractName: contract.template.title,
        });
      } else if (['DECLINED', 'REJECTED', 'CANCELLED'].includes(next)) {
        await this.notifyAdmins('contract.rejected', {
          contractId: contract.id,
          contractName: contract.template.title,
          reason: input.reason,
        });
      }
    } else {
      await this.prisma.contract.update({
        where: { id: contractId },
        data: {
          providerStatus: input.providerStatus ?? contract.providerStatus,
          providerPayload: toJson(input.raw),
          lastSyncedAt: new Date(),
        },
      });
    }
  }

  private async refreshManualCompletion(
    contract: Contract & {
      parties: ContractParty[];
      template: { title: string };
    },
    actor: AccessPayload,
  ) {
    const threshold = await this.settings.get<number>('contracts.dualConfirmThreshold');
    const dual = new Prisma.Decimal(contract.valueAmount).gte(threshold);
    const allConfirmed =
      contract.parties.length > 0 &&
      contract.parties.every((party) =>
        Boolean(party.confirmedAt && (!dual || party.secondConfirmedAt)),
      );
    const anyConfirmed = contract.parties.some((party) => Boolean(party.confirmedAt));
    let status: ContractStatus = contract.status;
    if (allConfirmed && contract.signedFileObjectId) status = 'SIGNED';
    else if (anyConfirmed) status = 'PARTIALLY_SIGNED';

    if (status !== contract.status) {
      await this.prisma.contract.update({
        where: { id: contract.id },
        data: {
          status,
          signedAt: status === 'SIGNED' ? (contract.signedAt ?? new Date()) : contract.signedAt,
        },
      });
      if (status === 'SIGNED') {
        await this.notifyParties(contract, 'contract.signed', {
          contractId: contract.id,
          contractName: contract.template.title,
        });
      }
    }
    const reloaded = await this.loadContract(contract.id);
    return this.contractView(reloaded, actor);
  }

  private async buildProviderMapping(
    contract: Contract & {
      template: { type: PrismaContractType; title: string };
      parties: ContractParty[];
    },
  ) {
    const partners: Array<ProviderPartner & { partyId: string }> = [];
    const customers: ProviderCustomer[] = [];
    const partyUpdates: PartyUpdate[] = [];
    const seenDocuments = new Set<string>();
    const templateType = contract.template.type;
    for (const party of contract.parties) {
      if (party.role.toLowerCase() === 'cvc') {
        const documentNumber =
          party.documentNumber ??
          this.config.get<string>('contract.vcontract.creator.documentNumber', '');
        if (!documentNumber) {
          throw this.badRequest(
            'CONTRACT_CVC_DOCUMENT_MISSING',
            'CVC tham gia ký nhưng chưa cấu hình VCONTRACT_CREATOR_DOCUMENT.',
          );
        }
        const normalized = normalizeDocument(documentNumber);
        partners.push({
          partyId: party.id,
          documentNumber: normalized,
          order: party.signOrder || 1,
          signFree: false,
          signType: 'normal',
          signerInfoList: [
            {
              username:
                party.signerUsername ?? this.config.get<string>('contract.vcontract.username', ''),
              signRole: 'signer',
              order: party.signOrder || 1,
              signMethod: 'OTP',
            },
          ],
        });
        partyUpdates.push({
          partyId: party.id,
          documentNumber: normalized,
          partyType: 'organization',
        });
        continue;
      }
      if (!party.userId) {
        // P5.7: foreign suppliers sign on paper. The vContract API requires a
        // Vietnamese address code and domestic identity document.
        throw this.badRequest(
          'CONTRACT_EXTERNAL_PARTY_MANUAL_ONLY',
          `Bên ngoài "${party.displayName}" phải ký thủ công (CONTRACT_PROVIDER=manual).`,
        );
      }
      const mapped = await this.mapParty(contract.id, party, templateType);
      const documentNumber = normalizeDocument(mapped.partner.documentNumber);
      if (seenDocuments.has(documentNumber)) {
        throw this.badRequest(
          'CONTRACT_DUPLICATE_DOCUMENT',
          'Số giấy tờ/MST của các bên không được trùng nhau.',
        );
      }
      seenDocuments.add(documentNumber);
      customers.push(mapped.customer);
      partners.push({ ...mapped.partner, documentNumber, partyId: party.id });
      partyUpdates.push({
        partyId: party.id,
        documentNumber,
        partyType: mapped.customer.businessType === 1 ? 'organization' : 'individual',
      });
    }
    if (partners.length === 0) {
      throw this.badRequest('CONTRACT_PARTIES_MISSING', 'Hợp đồng chưa có bên ký.');
    }
    return { customers, partners, partyUpdates };
  }

  private async persistPartyMapping(updates: PartyUpdate[]) {
    await Promise.all(
      updates.map((update) =>
        this.prisma.contractParty.update({
          where: { id: update.partyId },
          data: {
            documentNumber: update.documentNumber,
            partyType: update.partyType,
          },
        }),
      ),
    );
  }

  private async mapParty(
    contractId: string,
    party: ContractParty,
    _templateType: PrismaContractType,
  ): Promise<MappedParty> {
    if (party.userId) {
      const user = await this.prisma.user.findUnique({
        where: { id: party.userId },
        include: {
          profile: true,
          addresses: { orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }], take: 1 },
          kycSubmissions: {
            where: { status: 'APPROVED' },
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
      });
      if (!user?.profile) {
        throw this.badRequest(
          'CONTRACT_PROFILE_MISSING',
          `Bên "${party.displayName}" chưa có hồ sơ để lập hợp đồng.`,
        );
      }
      const profile = user.profile;
      const organization = profile.orgType === 'COMPANY';
      const kyc = user.kycSubmissions[0];
      const address = user.addresses[0];
      if (!address?.cityCode || !address.districtCode || !address.wardCode) {
        throw this.badRequest(
          'CONTRACT_ADDRESS_CODE_MISSING',
          `Địa chỉ của "${profile.displayName}" thiếu mã tỉnh/huyện/xã vContract. Cập nhật địa chỉ trước khi gửi.`,
        );
      }
      await this.assertCatalogCodes(address.cityCode, address.districtCode, address.wardCode);

      let documentNumber = party.documentNumber ?? party.taxCode ?? '';
      if (!documentNumber) {
        if (organization) documentNumber = profile.taxId ?? '';
        if (!documentNumber && kyc?.cccdNumberEnc) {
          documentNumber = decryptAesGcm(
            kyc.cccdNumberEnc,
            this.config.get<string>('encryption.key', ''),
          );
        }
      }
      if (!documentNumber) {
        throw this.badRequest(
          'CONTRACT_IDENTITY_MISSING',
          `"${profile.displayName}" chưa có CCCD/MST để lập hợp đồng.`,
        );
      }
      const normalized = normalizeDocument(documentNumber);
      const customer: ProviderCustomer = {
        cusName: profile.displayName,
        businessType: organization ? 1 : 2,
        contactInfo: {
          address: [address.line, address.ward, address.district, address.city]
            .filter(Boolean)
            .join(', '),
          cityCode: address.cityCode,
          districtCode: address.districtCode,
          wardCode: address.wardCode,
          phone: address.phone,
          email: user.email,
        },
        identityInfo: {
          documentType: organization ? '30003' : '30002',
          documentNumber: normalized,
          issuedAt: kyc?.cccdIssuedAt?.toISOString(),
          issuedPlace: kyc?.cccdIssuedPlace ?? undefined,
        },
        ...(organization
          ? {
              taxCode: normalizeDocument(profile.taxId ?? ''),
              represent: {
                fullName: profile.representativeName ?? profile.displayName,
                position: 'Người đại diện',
                documentNumber: normalized,
              },
            }
          : {}),
      };
      return {
        customer,
        partner: {
          documentNumber: organization
            ? normalizeDocument(profile.taxId ?? normalized)
            : normalized,
          order: party.signOrder || 1,
          signFree: party.signFree,
          signType: 'normal',
        },
      };
    }

    // External party (e.g. foreign supplier): fields must be filled by admin.
    const documentNumber = normalizeDocument(party.documentNumber ?? '');
    if (!documentNumber || !party.contactAddress || !party.contactPhone || !party.contactEmail) {
      throw this.badRequest(
        'CONTRACT_EXTERNAL_PARTY_INCOMPLETE',
        `Bên ngoài "${party.displayName}" cần số giấy tờ, địa chỉ, điện thoại và email (PATCH /contracts/:id/parties/:partyId).`,
      );
    }
    const organization = party.partyType === 'organization';
    return {
      customer: {
        cusName: party.displayName,
        businessType: organization ? 1 : 2,
        contactInfo: {
          address: party.contactAddress,
          cityCode: '',
          districtCode: '',
          wardCode: '',
          phone: party.contactPhone,
          email: party.contactEmail,
        },
        identityInfo: {
          documentType: organization ? '30003' : '30002',
          documentNumber,
          issuedAt: party.identityIssuedAt?.toISOString(),
          issuedPlace: party.identityIssuedPlace ?? undefined,
        },
        ...(organization
          ? {
              taxCode: normalizeDocument(party.taxCode ?? documentNumber),
              represent: { fullName: party.displayName, position: 'Người đại diện' },
            }
          : {}),
      },
      partner: {
        documentNumber: organization
          ? normalizeDocument(party.taxCode ?? documentNumber)
          : documentNumber,
        order: party.signOrder || 1,
        signFree: party.signFree,
        signType: 'normal',
      },
    };
  }

  private async assertCatalogCodes(cityCode: string, districtCode: string, wardCode: string) {
    const [city, district, ward] = await Promise.all([
      this.prisma.vcontractCity.findUnique({ where: { code: cityCode }, select: { code: true } }),
      this.prisma.vcontractDistrict.findUnique({
        where: { code: districtCode },
        select: { code: true },
      }),
      this.prisma.vcontractWard.findUnique({ where: { code: wardCode }, select: { code: true } }),
    ]);
    if (!city || !district || !ward) {
      throw this.badRequest(
        'CONTRACT_ADDRESS_CATALOG_MISSING',
        'Danh mục tỉnh/huyện/xã vContract chưa đồng bộ hoặc mã địa chỉ không tồn tại.',
      );
    }
  }

  private creatorInfo(): Record<string, unknown> {
    return {
      fullName: this.config.get<string>('contract.vcontract.creator.name', 'CVC'),
      documentNumber: this.config.get<string>('contract.vcontract.creator.documentNumber', ''),
      email: this.config.get<string>('contract.vcontract.creator.email', ''),
      phone: this.config.get<string>('contract.vcontract.creator.phone', ''),
      username: this.config.get<string>('contract.vcontract.username', ''),
    };
  }

  private contractTypeCode(type: PrismaContractType): string {
    return this.config.get<string>(`contract.vcontract.contractTypes.${type}`, '');
  }

  private async uniqueContractCode(
    contract: Contract & { template: { type: PrismaContractType } },
  ): Promise<string> {
    const existing = contract.providerContractCode ?? contract.providerRef;
    if (existing && existing.length <= 50 && !/\s/.test(existing)) {
      const duplicate = await this.prisma.contract.findFirst({
        where: {
          OR: [{ providerContractCode: existing }, { providerRef: existing }],
          id: { not: contract.id },
        },
        select: { id: true },
      });
      if (!duplicate) return existing;
    }
    const prefix =
      contract.template.type === 'SOURCING'
        ? 'CVC-SRC'
        : contract.template.type === 'PARTICIPATION'
          ? 'CVC-PT'
          : 'CVC-RTL';
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const code = uniqueCode(prefix, 50);
      const duplicate = await this.prisma.contract.findFirst({
        where: {
          OR: [{ providerContractCode: code }, { providerRef: code }],
          id: { not: contract.id },
        },
        select: { id: true },
      });
      if (!duplicate) return code;
    }
    throw this.conflict('CONTRACT_CODE_DUPLICATE', 'Không sinh được contractCode duy nhất.');
  }

  private async resolvePdf(
    input: SendContractInput,
  ): Promise<{ key: string; hash: string; size: number }> {
    let buffer: Buffer;
    if (input.pdfBase64) {
      const raw = input.pdfBase64.includes(',')
        ? input.pdfBase64.slice(input.pdfBase64.indexOf(',') + 1)
        : input.pdfBase64;
      try {
        buffer = Buffer.from(raw, 'base64');
      } catch {
        throw this.badRequest('CONTRACT_FILE_INVALID', 'Nội dung PDF base64 không hợp lệ.');
      }
    } else if (input.documentFileId) {
      const file = await this.prisma.fileObject.findUnique({
        where: { id: input.documentFileId },
      });
      if (!file || file.status !== 'READY') {
        throw this.badRequest(
          'CONTRACT_FILE_INVALID',
          'File PDF không tồn tại hoặc chưa sẵn sàng.',
        );
      }
      if (file.sizeBytes > 10 * 1024 * 1024) {
        throw this.badRequest('CONTRACT_FILE_TOO_LARGE', 'File hợp đồng vượt quá 10MB.');
      }
      buffer = await this.s3.getObjectBuffer(file.bucket, file.s3Key);
    } else {
      throw this.badRequest('CONTRACT_FILE_MISSING', 'Thiếu file PDF.');
    }
    if (buffer.length === 0 || buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
      throw this.badRequest('CONTRACT_FILE_INVALID', 'File gửi lên không phải PDF hợp lệ.');
    }
    if (buffer.length > 10 * 1024 * 1024) {
      throw this.badRequest('CONTRACT_FILE_TOO_LARGE', 'File hợp đồng vượt quá 10MB.');
    }
    const key = `contracts/${randomBytes(8).toString('hex')}.pdf`;
    await this.s3.uploadObject(this.s3.privateBucket, key, buffer, 'application/pdf');
    return {
      key,
      hash: createHash('sha256').update(buffer).digest('hex'),
      size: buffer.length,
    };
  }

  private verifyCallbackToken(authorization?: string) {
    const expected = this.config.get<string>('contract.vcontract.callbackToken', '');
    if (!expected) {
      throw new UnauthorizedException({
        code: 'CALLBACK_TOKEN_NOT_CONFIGURED',
        message: 'Chưa cấu hình VCONTRACT_CALLBACK_TOKEN.',
      });
    }
    const provided = (authorization ?? '').replace(/^Bearer\s+/i, '').trim();
    const a = Buffer.from(provided);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new UnauthorizedException({
        code: ErrorCode.Unauthorized,
        message: 'Callback không có token hợp lệ.',
      });
    }
  }

  private assertFreshCallback(body: Record<string, unknown>) {
    const maxSkew = this.config.get<number>('contract.vcontract.callbackMaxSkewSeconds', 300);
    const raw = body.timestamp ?? body.sentAt ?? body.createdAt ?? body.time;
    if (raw === undefined || raw === null) return; // format not guaranteed by UAT
    let timestamp: number;
    if (typeof raw === 'number') {
      timestamp = raw > 10_000_000_000 ? raw : raw * 1000;
    } else {
      const parsed = Date.parse(String(raw));
      if (Number.isNaN(parsed)) return;
      timestamp = parsed;
    }
    if (Date.now() - timestamp > maxSkew * 1000) {
      throw this.badRequest('CALLBACK_REPLAY', 'Callback quá cũ hoặc bị gửi lại.');
    }
  }

  private pickSigningParty(
    contract: Contract & { parties: ContractParty[] },
    actor: AccessPayload,
    partyId?: string,
  ) {
    if (partyId) {
      const party = contract.parties.find((row) => row.id === partyId);
      if (!party)
        throw new NotFoundException({
          code: ErrorCode.NotFound,
          message: 'Không tìm thấy bên ký.',
        });
      if (!this.isStaff(actor) && party.userId !== actor.sub) {
        throw new ForbiddenException({
          code: ErrorCode.Forbidden,
          message: 'Bạn không phải bên ký này.',
        });
      }
      return party;
    }
    const own = contract.parties.find((party) => party.userId === actor.sub);
    if (own) return own;
    const candidate = contract.parties.find((party) => party.role.toLowerCase() !== 'cvc');
    if (!candidate) {
      throw this.badRequest('CONTRACT_PARTY_MISSING', 'Hợp đồng chưa có bên ký.');
    }
    return candidate;
  }

  private async loadContract(contractId: string) {
    const contract = await this.prisma.contract.findUnique({
      where: { id: contractId },
      include: CONTRACT_INCLUDE,
    });
    if (!contract) {
      throw new NotFoundException({
        code: ErrorCode.NotFound,
        message: 'Không tìm thấy hợp đồng.',
      });
    }
    return contract;
  }

  private contractView(
    contract: Contract & {
      template: { id: string; type: PrismaContractType; version: number; title: string };
      parties: ContractParty[];
      signatures: Array<{ id: string; partyId: string; method: string; signedAt: Date }>;
      signedFile: { id: string; sizeBytes: number; status: string; scanStatus: string } | null;
    },
    actor: AccessPayload,
  ) {
    const staff = this.isStaff(actor);
    return {
      id: contract.id,
      ownerType: contract.ownerType,
      ownerId: contract.ownerId,
      template: contract.template,
      templateVersion: contract.templateVersion,
      status: contract.status,
      provider: contract.provider,
      providerRef: contract.providerRef,
      providerContractCode: staff ? contract.providerContractCode : undefined,
      providerStatus: contract.providerStatus,
      sentAt: contract.sentAt,
      signedAt: contract.signedAt,
      expiresAt: contract.expiresAt,
      declinedReason: contract.declinedReason,
      valueAmount: contract.valueAmount.toString(),
      currency: contract.currency,
      hasDocument: Boolean(contract.documentFileKey),
      hasSignedFile: Boolean(contract.signedFileObjectId),
      signedFile: contract.signedFile,
      parties: contract.parties.map((party) => ({
        id: party.id,
        role: party.role,
        displayName: party.displayName,
        userId: staff ? party.userId : undefined,
        partyType: party.partyType,
        documentNumber: staff ? party.documentNumber : undefined,
        signOrder: party.signOrder,
        signFree: party.signFree,
        signStatus: party.signStatus,
        confirmedAt: party.confirmedAt,
        secondConfirmedAt: party.secondConfirmedAt,
        canSign: Boolean(contract.providerContractCode),
      })),
      signatures: contract.signatures.map((signature) => ({
        id: signature.id,
        partyId: signature.partyId,
        method: signature.method,
        signedAt: signature.signedAt,
      })),
      ...(staff ? { providerPayload: contract.providerPayload } : {}),
      createdAt: contract.createdAt,
      updatedAt: contract.updatedAt,
    };
  }

  private assertCanView(actor: AccessPayload, contract: Contract & { parties: ContractParty[] }) {
    if (this.isStaff(actor)) return;
    if (!contract.parties.some((party) => party.userId === actor.sub)) {
      throw new NotFoundException({
        code: ErrorCode.NotFound,
        message: 'Không tìm thấy hợp đồng.',
      });
    }
  }

  private assertCanManage(
    actor: AccessPayload,
    _contract: Contract & { parties: ContractParty[] },
  ) {
    if (this.isStaff(actor)) return;
    throw new ForbiddenException({
      code: ErrorCode.Forbidden,
      message: 'Chỉ admin/sales được quản lý hợp đồng.',
    });
  }

  private isStaff(actor: AccessPayload): boolean {
    return ['admin', 'sales', 'inspector'].includes(actor.role);
  }

  private async notifyParties(
    contract: Contract & { parties: ContractParty[] },
    event: string,
    data: Record<string, unknown>,
  ) {
    const userIds = [
      ...new Set(contract.parties.map((party) => party.userId).filter(Boolean)),
    ] as string[];
    await Promise.all(
      userIds.map((userId) =>
        this.notifications.emit(event, userId, data).catch((error) => {
          this.logger.warn(
            { event, userId, err: error instanceof Error ? error.message : String(error) },
            'contract notification failed',
          );
        }),
      ),
    );
  }

  private async notifyAdmins(event: string, data: Record<string, unknown>) {
    const roles = await this.prisma.userRole.findMany({
      where: { role: { in: ADMIN_ROLES } },
      select: { userId: true },
    });
    const userIds = [...new Set(roles.map((row) => row.userId))];
    await Promise.all(
      userIds.map((userId) =>
        this.notifications.emit(event, userId, data).catch((error) => {
          this.logger.warn(
            { event, userId, err: error instanceof Error ? error.message : String(error) },
            'contract admin notification failed',
          );
        }),
      ),
    );
  }

  private raiseProviderError(error: unknown): never {
    if (error instanceof VcontractApiError) {
      throw new BadRequestException({
        code:
          error.code.startsWith('VCONTRACT_') || error.code.startsWith('0x')
            ? error.code
            : `VCONTRACT_${error.code}`,
        message: error.message,
        details: { providerCode: error.code },
      });
    }
    throw error;
  }

  private badRequest(code: string, message: string) {
    return new BadRequestException({ code, message });
  }

  private conflict(code: string, message: string) {
    return new ConflictException({ code, message });
  }
}

function normalizeDocument(value: string): string {
  return value.replace(/\s+/g, '').trim();
}

function uniqueCode(prefix: string, maxLength: number): string {
  const stamp = Date.now().toString(36).toUpperCase();
  const random = randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${stamp}-${random}`.slice(0, maxLength);
}

function toJson(value: unknown): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  if (value === undefined) return Prisma.JsonNull;
  return value as Prisma.InputJsonValue;
}

interface ExtractedCallback {
  requestCode?: string;
  contractCode?: string;
  notiType?: string;
  notiStatus?: string;
  contractStatus?: string;
  message?: string;
}

export function extractCallbackFields(body: Record<string, unknown>): ExtractedCallback {
  const data =
    body.data && typeof body.data === 'object' && !Array.isArray(body.data)
      ? (body.data as Record<string, unknown>)
      : {};
  const firstString = (...values: unknown[]): string | undefined => {
    for (const value of values) {
      if (typeof value === 'string' && value) return value;
      if (Array.isArray(value) && typeof value[0] === 'string' && value[0]) return value[0];
    }
    return undefined;
  };
  return {
    requestCode: firstString(body.requestCode, data.requestCode),
    contractCode: firstString(
      body.contractCode,
      data.contractCode,
      body.contractNo,
      data.contractNo,
    ),
    notiType: firstString(body.type, body.notiType, body.notificationType, data.type),
    notiStatus: firstString(
      body.status,
      body.notiStatus,
      body.action,
      body.notificationStatus,
      data.status,
    ),
    contractStatus: firstString(body.contractStatus, data.contractStatus),
    message: firstString(body.message, body.description, data.message),
  };
}

export function statusFromProviderResult(raw: unknown): ContractStatus | null {
  const status = normalizeProviderContractStatus(raw);
  return statusFromProviderStatus(status);
}

export function statusFromProviderStatus(
  status: 'DRAFT' | 'PROCESSING' | 'FINISHED' | 'REJECTED' | 'CANCEL' | 'UNKNOWN',
): ContractStatus | null {
  switch (status) {
    case 'DRAFT':
      return 'PENDING_SIGNATURE';
    // PROCESSING means "the provider is working on it"; only callbacks tell us
    // whether a party actually signed. Leave the local status untouched.
    case 'PROCESSING':
      return null;
    case 'FINISHED':
      return 'SIGNED';
    case 'REJECTED':
      return 'REJECTED';
    case 'CANCEL':
      return 'CANCELLED';
    default:
      return null;
  }
}
