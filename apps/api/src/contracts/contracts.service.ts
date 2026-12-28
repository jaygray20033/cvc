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

import {
  type ContractVariables,
  DEFAULT_RISK_WARNING,
  formatDateVn,
  formatVnd,
  renderContractTemplate,
} from '../campaigns/participation-contract';
import { AuditService } from '../common/audit/audit.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { ErrorCode } from '../common/errors/error-codes';
import { S3Service } from '../common/storage/s3.service';
import { decryptAesGcm } from '../common/utils/encryption';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { QueueService } from '../queue/queue.service';
import { SystemSettingsService } from '../settings/system-settings.service';
import { ContractPdfService } from './contract-pdf.service';
import {
  CONTRACT_PROVIDER,
  type ContractProvider,
  type ContractSubmitInput,
  type ProviderCustomer,
  type ProviderPartner,
} from './contract-provider.types';
import type {
  ActivateContractTemplateInput,
  ApproveContractTemplateInput,
  CancelContractInput,
  CreateContractFromOwnerInput,
  CreateContractTemplateInput,
  ListContractsQueryInput,
  ListProviderEventsQueryInput,
  RenderContractInput,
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
  template: { select: { id: true, type: true, version: true, title: true, locale: true } },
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

// P5.4 — the owner (order/participation/registration) is the only source of
// contract variables. Values are already formatted for the template renderer.
interface OwnerContractParty {
  role: string;
  displayName: string;
  userId?: string;
  partyType?: string;
  documentNumber?: string;
  contactAddress?: string;
  contactPhone?: string;
  contactEmail?: string;
  signOrder?: number;
}

interface OwnerContractData {
  templateType: PrismaContractType;
  valueAmount: Prisma.Decimal | number | string;
  currency: string;
  supplierCountry?: string | null;
  vars: ContractVariables;
  parties: OwnerContractParty[];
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
    private readonly pdf: ContractPdfService,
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
      const supplierOrderIds = await this.supplierOrderIdsFor(actor);
      if (supplierOrderIds.length > 0) {
        where.OR = [
          { parties: { some: { userId: actor.sub } } },
          { ownerType: 'sourcing_order', ownerId: { in: supplierOrderIds } },
        ];
      } else {
        where.parties = { some: { userId: actor.sub } };
      }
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
    await this.assertCanView(actor, contract);
    return this.contractView(contract, actor);
  }

  async documentUrl(actor: AccessPayload, contractId: string) {
    const contract = await this.loadContract(contractId);
    await this.assertCanView(actor, contract);
    if (!contract.documentFileKey) {
      throw this.badRequest('CONTRACT_DOCUMENT_MISSING', 'Hợp đồng chưa có file PDF gốc.');
    }
    const url = await this.s3.presignGet(this.s3.privateBucket, contract.documentFileKey);
    return { url, expiresIn: 300 };
  }

  async signedFileUrl(actor: AccessPayload, contractId: string) {
    const contract = await this.loadContract(contractId);
    await this.assertCanView(actor, contract);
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

  // ---- templates + rendered documents (P5.4) -----------------------------

  async listTemplates(type?: PrismaContractType) {
    const templates = await this.prisma.contractTemplate.findMany({
      where: type ? { type } : undefined,
      orderBy: [{ type: 'asc' }, { version: 'desc' }],
    });
    return templates.map((template) => ({
      id: template.id,
      type: template.type,
      version: template.version,
      title: template.title,
      locale: template.locale,
      hasBilingualContent: Boolean(template.bilingualContent),
      isActive: template.isActive,
      signatureLayout: template.signatureLayout,
      legalApprovedBy: template.legalApprovedBy,
      legalApprovedAt: template.legalApprovedAt,
      legalApprovalNote: template.legalApprovalNote,
      createdAt: template.createdAt,
      updatedAt: template.updatedAt,
    }));
  }

  async createTemplate(actor: AccessPayload, input: CreateContractTemplateInput) {
    this.assertStaff(actor);
    const version =
      input.version ??
      ((
        await this.prisma.contractTemplate.aggregate({
          where: { type: input.type },
          _max: { version: true },
        })
      )._max.version ?? 0) + 1;
    const template = await this.prisma.contractTemplate.create({
      data: {
        type: input.type,
        version,
        title: input.title,
        locale: input.bilingualContent ? 'vi-en' : (input.locale ?? 'vi'),
        content: input.content,
        bilingualContent: input.bilingualContent ?? null,
        signatureLayout: input.signatureLayout
          ? (input.signatureLayout as unknown as Prisma.InputJsonValue)
          : Prisma.JsonNull,
        isActive: input.isActive ?? false,
      },
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'contract.template_created',
      entityType: 'contract_template',
      entityId: template.id,
      after: { type: template.type, version: template.version, isActive: template.isActive },
    });
    return template;
  }

  async approveTemplate(
    actor: AccessPayload,
    templateId: string,
    input: ApproveContractTemplateInput,
  ) {
    this.assertStaff(actor);
    const template = await this.prisma.contractTemplate.findUnique({ where: { id: templateId } });
    if (!template) {
      throw new NotFoundException({
        code: ErrorCode.NotFound,
        message: 'Không tìm thấy mẫu hợp đồng.',
      });
    }
    const updated = await this.prisma.contractTemplate.update({
      where: { id: templateId },
      data: {
        legalApprovedBy: actor.sub,
        legalApprovedAt: new Date(),
        legalApprovalNote: input.note ?? template.legalApprovalNote,
      },
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'contract.template_approved',
      entityType: 'contract_template',
      entityId: templateId,
      after: { note: input.note },
    });
    return updated;
  }

  async activateTemplate(
    actor: AccessPayload,
    templateId: string,
    input: ActivateContractTemplateInput,
  ) {
    this.assertStaff(actor);
    const template = await this.prisma.contractTemplate.findUnique({ where: { id: templateId } });
    if (!template) {
      throw new NotFoundException({
        code: ErrorCode.NotFound,
        message: 'Không tìm thấy mẫu hợp đồng.',
      });
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      if (input.active) {
        await tx.contractTemplate.updateMany({
          where: { type: template.type, id: { not: templateId }, isActive: true },
          data: { isActive: false },
        });
      }
      return tx.contractTemplate.update({
        where: { id: templateId },
        data: { isActive: input.active },
      });
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: input.active ? 'contract.template_activated' : 'contract.template_deactivated',
      entityType: 'contract_template',
      entityId: templateId,
    });
    return updated;
  }

  async renderDocument(actor: AccessPayload, contractId: string, input: RenderContractInput) {
    const contract = await this.loadContract(contractId);
    this.assertCanManage(actor, contract);
    if (isTerminalContractStatus(contract.status)) {
      throw this.conflict('CONTRACT_TERMINAL', 'Hợp đồng đã kết thúc, không tạo bản mới.');
    }
    const template = await this.prisma.contractTemplate.findUnique({
      where: { id: contract.templateId },
    });
    if (!template) {
      throw new NotFoundException({
        code: ErrorCode.NotFound,
        message: 'Không tìm thấy mẫu hợp đồng.',
      });
    }
    let owner: OwnerContractData | null = null;
    try {
      owner = await this.loadOwnerContractData(contract.ownerType, contract.ownerId);
    } catch {
      owner = null;
    }
    const useBilingual = this.shouldUseBilingualContent(template, owner, input);
    const sourceTemplate =
      useBilingual && template.bilingualContent ? template.bilingualContent : template.content;
    const content =
      input.content ??
      renderContractTemplate(
        sourceTemplate,
        await this.buildContractVariables(contract, owner, template.id),
      );
    const reviewed = input.reviewVersion
      ? await this.prisma.contractVersion.findUniqueOrThrow({
          where: { contractId_version: { contractId, version: input.reviewVersion } },
        })
      : null;
    const rendered = await this.renderAndStoreVersion(
      contract,
      template,
      reviewed?.content ?? content,
      input.reviewVersion,
    );
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'contract.document_rendered',
      entityType: 'contract',
      entityId: contract.id,
      after: {
        version: rendered.version,
        pdfFileKey: rendered.pdfFileKey,
        pdfSizeBytes: rendered.pdfSizeBytes,
        templateId: template.id,
        templateVersion: template.version,
        locale: useBilingual ? 'vi-en' : 'vi',
      },
    });
    const fresh = await this.loadContract(contract.id);
    return {
      ...this.contractView(fresh, actor),
      renderedVersion: rendered.version,
      renderedLocale: useBilingual ? 'vi-en' : 'vi',
    };
  }

  async listVersions(actor: AccessPayload, contractId: string) {
    const contract = await this.loadContract(contractId);
    await this.assertCanView(actor, contract);
    const versions = await this.prisma.contractVersion.findMany({
      where: { contractId },
      orderBy: { version: 'desc' },
      select: {
        id: true,
        version: true,
        templateId: true,
        templateVersion: true,
        pdfFileKey: true,
        pdfFileHash: true,
        pdfSizeBytes: true,
        renderedAt: true,
        createdAt: true,
      },
    });
    return {
      contractId,
      currentVersion: contract.documentVersion,
      items: versions.map(({ pdfFileKey, ...version }) => ({
        ...version,
        hasPdf: Boolean(pdfFileKey),
      })),
    };
  }

  async versionDocumentUrl(actor: AccessPayload, contractId: string, version: number) {
    const contract = await this.loadContract(contractId);
    await this.assertCanView(actor, contract);
    const row = await this.prisma.contractVersion.findUnique({
      where: { contractId_version: { contractId, version } },
    });
    if (!row || !row.pdfFileKey) {
      throw this.badRequest('CONTRACT_VERSION_PDF_MISSING', 'Phiên bản này chưa có PDF.');
    }
    const url = await this.s3.presignGet(this.s3.privateBucket, row.pdfFileKey);
    return { url, expiresIn: 300, version: row.version, pdfSizeBytes: row.pdfSizeBytes };
  }

  async createFromOwner(actor: AccessPayload, input: CreateContractFromOwnerInput) {
    this.assertStaff(actor);
    const existing = await this.prisma.contract.findFirst({
      where: {
        ownerType: input.ownerType,
        ownerId: input.ownerId,
        status: { notIn: ['CANCELLED', 'EXPIRED', 'REJECTED', 'DECLINED'] },
      },
      select: { id: true },
    });
    if (existing) {
      throw this.conflict(
        'CONTRACT_ALREADY_EXISTS',
        'Hồ sơ này đã có hợp đồng đang xử lý. Hủy/hết hạn hợp đồng cũ trước khi tạo lại.',
      );
    }
    const owner = await this.loadOwnerContractData(input.ownerType, input.ownerId);
    const template = input.templateId
      ? await this.prisma.contractTemplate.findUnique({ where: { id: input.templateId } })
      : await this.prisma.contractTemplate.findFirst({
          where: { type: owner.templateType, isActive: true },
          orderBy: { version: 'desc' },
        });
    if (!template) {
      throw this.conflict(
        'CONTRACT_TEMPLATE_MISSING',
        `Chưa có mẫu hợp đồng ${owner.templateType} đang hoạt động.`,
      );
    }
    const contractNo = `CVC-${owner.templateType.slice(0, 2)}-${randomBytes(4).toString('hex').toUpperCase()}`;
    const useBilingual = this.shouldUseBilingualContent(template, owner, input);
    const sourceTemplate =
      useBilingual && template.bilingualContent ? template.bilingualContent : template.content;
    const content = renderContractTemplate(sourceTemplate, {
      ...owner.vars,
      contractNo,
      signedDate: formatDateVn(new Date()),
    });
    const created = await this.prisma.contract.create({
      data: {
        ownerType: input.ownerType,
        ownerId: input.ownerId,
        templateId: template.id,
        templateVersion: template.version,
        status: 'DRAFT',
        provider: this.provider.driver,
        providerRef: contractNo,
        valueAmount: owner.valueAmount,
        currency: owner.currency,
        versions: {
          create: {
            version: 1,
            content,
            templateId: template.id,
            templateVersion: template.version,
          },
        },
        parties: { create: owner.parties },
      },
      include: CONTRACT_INCLUDE,
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'contract.created_from_owner',
      entityType: 'contract',
      entityId: created.id,
      after: { ownerType: input.ownerType, ownerId: input.ownerId, templateId: template.id },
    });
    if (input.autoRender !== false) {
      await this.renderDocument(actor, created.id, {
        bilingual: input.bilingual,
        locale: input.locale,
      });
    }
    return this.detail(actor, created.id);
  }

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
    await this.assertUniquePartyDocuments(contract);
    if (input.documentFileId || input.pdfBase64) {
      document = await this.resolvePdf(input);
    } else if (contract.documentFileKey) {
      document = {
        key: contract.documentFileKey,
        hash: contract.documentFileHash ?? '',
        size: 0,
      };
    } else {
      // P5.4 — auto-render the unsigned PDF from the owner + template before
      // sending. vContract rejects a PDF that already carries a signature.
      const template = await this.prisma.contractTemplate.findUnique({
        where: { id: contract.templateId },
      });
      if (!template) {
        throw new NotFoundException({
          code: ErrorCode.NotFound,
          message: 'Không tìm thấy mẫu hợp đồng.',
        });
      }
      const latest = await this.prisma.contractVersion.findFirst({
        where: { contractId: contract.id },
        orderBy: { version: 'desc' },
        select: { content: true },
      });
      const vars = await this.buildContractVariables(contract, undefined, template.id);
      let ownerForLocale: OwnerContractData | null = null;
      if (!latest?.content) {
        try {
          ownerForLocale = await this.loadOwnerContractData(contract.ownerType, contract.ownerId);
        } catch {
          ownerForLocale = null;
        }
      }
      const fallbackRaw =
        this.shouldUseBilingualContent(template, ownerForLocale, {}) && template.bilingualContent
          ? template.bilingualContent
          : template.content;
      const content = renderContractTemplate(latest?.content ?? fallbackRaw, vars);
      const rendered = await this.renderAndStoreVersion(contract, template, content);
      document = {
        key: rendered.pdfFileKey,
        hash: rendered.pdfFileHash,
        size: rendered.pdfSizeBytes,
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
        throw this.badRequest(
          'CONTRACT_FILE_TOO_LARGE',
          'Dịch vụ ký VContract chỉ nhận PDF tối đa 10 MB.',
        );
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
    await this.assertCanView(actor, contract);
    if (!contract.providerRequestCode || !contract.providerContractCode) {
      throw this.conflict('CONTRACT_NOT_SENT', 'Hợp đồng chưa được gửi cho nhà cung cấp.');
    }
    const party = this.pickSigningParty(contract, actor, partyId);
    this.assertCanSignNow(contract, party);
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

  async prepareParticipationContract(actor: AccessPayload, participationId: string) {
    const participation = await this.prisma.participation.findUnique({
      where: { id: participationId },
      select: { id: true, userId: true, status: true },
    });
    if (!participation) {
      throw new NotFoundException({
        code: ErrorCode.NotFound,
        message: 'Không tìm thấy lượt tham gia.',
      });
    }
    if (!this.isStaff(actor) && participation.userId !== actor.sub) {
      throw new NotFoundException({
        code: ErrorCode.NotFound,
        message: 'Không tìm thấy lượt tham gia.',
      });
    }

    const existing = await this.prisma.contract.findFirst({
      where: {
        ownerType: 'participation',
        ownerId: participationId,
        status: { notIn: ['CANCELLED', 'EXPIRED', 'REJECTED', 'DECLINED'] },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, status: true },
    });

    const internalStaffActor: AccessPayload = {
      ...actor,
      role: 'admin',
    };

    if (existing) {
      if (existing.status === 'DRAFT') {
        await this.send(internalStaffActor, existing.id, { autoStart: true });
      }
      return this.detail(actor, existing.id);
    }

    if (participation.status !== 'PENDING_SIGN') {
      throw this.conflict(
        'INVALID_PARTICIPATION_STATE',
        'Lượt tham gia không còn ở trạng thái chờ ký thỏa thuận.',
      );
    }

    const created = await this.createFromOwner(internalStaffActor, {
      ownerType: 'participation',
      ownerId: participationId,
      autoRender: true,
    });
    await this.send(internalStaffActor, created.id, { autoStart: true });
    return this.detail(actor, created.id);
  }

  async prepareRetailRegistrationContract(actor: AccessPayload, registrationId: string) {
    const registration = await this.prisma.retailRegistration.findUnique({
      where: { id: registrationId },
      select: { id: true, userId: true, status: true },
    });
    if (!registration) {
      throw new NotFoundException({
        code: ErrorCode.NotFound,
        message: 'Không tìm thấy đăng ký nhận bán.',
      });
    }
    if (!this.isStaff(actor) && registration.userId !== actor.sub) {
      throw new NotFoundException({
        code: ErrorCode.NotFound,
        message: 'Không tìm thấy đăng ký nhận bán.',
      });
    }

    const existing = await this.prisma.contract.findFirst({
      where: {
        ownerType: 'retail_registration',
        ownerId: registrationId,
        status: { notIn: ['CANCELLED', 'EXPIRED', 'REJECTED', 'DECLINED'] },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, status: true },
    });

    const internalStaffActor: AccessPayload = {
      ...actor,
      role: 'admin',
    };

    if (existing) {
      if (existing.status === 'DRAFT') {
        await this.send(internalStaffActor, existing.id, { autoStart: true });
      }
      return this.detail(actor, existing.id);
    }

    if (registration.status !== 'PENDING_SIGN') {
      throw this.conflict(
        'RETAIL_NOT_READY_TO_SIGN',
        'Đăng ký chưa được admin duyệt hoặc đã ký trước đó.',
      );
    }

    const created = await this.createFromOwner(internalStaffActor, {
      ownerType: 'retail_registration',
      ownerId: registrationId,
      autoRender: true,
    });
    await this.send(internalStaffActor, created.id, { autoStart: true });
    return this.detail(actor, created.id);
  }

  async partyUploadSignedFile(actor: AccessPayload, contractId: string, input: SignedFileInput) {
    const contract = await this.loadContract(contractId);
    await this.assertCanView(actor, contract);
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
    const isStaff = actor.role === 'admin' || actor.role === 'sales';
    if (!isStaff && file.ownerId !== actor.sub) {
      throw new ForbiddenException({
        code: ErrorCode.Forbidden,
        message: 'Chỉ chủ sở hữu tệp hoặc nhân viên CVC mới được gắn tệp này.',
      });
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
      action: 'contract.signed_file_uploaded_by_party',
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
    this.assertCanSignNow(contract, party);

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
    if (isTerminalContractStatus(contract.status)) {
      throw this.conflict(
        'CONTRACT_TERMINAL',
        'Hợp đồng đã kết thúc, không được sửa thông tin bên ký.',
      );
    }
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
      notiType,
      notiStatus,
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

  // ---- P5.4 rendering helpers --------------------------------------------

  private async renderAndStoreVersion(
    contract: Contract & { parties: ContractParty[] },
    template: {
      id: string;
      type: PrismaContractType;
      version: number;
      title: string;
      signatureLayout: Prisma.JsonValue | null;
      legalApprovedAt: Date | null;
      legalApprovalNote: string | null;
    },
    content: string,
    reviewVersion?: number,
  ) {
    const version = reviewVersion ? reviewVersion + 1 : await this.nextVersion(contract.id);
    const buffer = await this.pdf.render({
      contractNo: contract.providerRef ?? contract.id,
      title: template.title,
      content,
      templateType: template.type,
      templateVersion: template.version,
      parties: contract.parties.map((party) => ({
        role: party.role,
        displayName: party.displayName,
        documentNumber: party.documentNumber,
        signOrder: party.signOrder,
      })),
      signatureLayout: template.signatureLayout,
      signedDate: new Date(),
      // Keep the legal-approval warning visible until C5 approves the template.
      legalApprovalNote: template.legalApprovedAt ? null : template.legalApprovalNote,
    });
    const pdfFileKey = reviewVersion
      ? `contracts/${contract.id}/v${version}-${randomBytes(8).toString('hex')}.pdf`
      : `contracts/${contract.id}/v${version}.pdf`;
    await this.s3.uploadObject(this.s3.privateBucket, pdfFileKey, buffer, 'application/pdf');
    const pdfFileHash = createHash('sha256').update(buffer).digest('hex');
    const renderedAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      if (reviewVersion) {
        const editable = await tx.contract.updateMany({
          where: { id: contract.id, status: 'DRAFT', documentVersion: 0 },
          data: { updatedAt: renderedAt },
        });
        const latest = await tx.contractVersion.findFirst({
          where: { contractId: contract.id },
          orderBy: { version: 'desc' },
          select: { version: true },
        });
        if (!editable.count || latest?.version !== reviewVersion)
          throw this.conflict(
            'CONTRACT_CHANGED',
            'Bản nháp đã thay đổi. Vui lòng xem lại trước khi xuất PDF.',
          );
      }
      await tx.contractVersion.upsert({
        where: { contractId_version: { contractId: contract.id, version } },
        create: {
          contractId: contract.id,
          version,
          content,
          templateId: template.id,
          templateVersion: template.version,
          pdfFileKey,
          pdfFileHash,
          pdfSizeBytes: buffer.length,
          renderedAt,
        },
        update: {
          content,
          templateId: template.id,
          templateVersion: template.version,
          pdfFileKey,
          pdfFileHash,
          pdfSizeBytes: buffer.length,
          renderedAt,
        },
      });
      await tx.contract.update({
        where: { id: contract.id },
        data: {
          documentFileKey: pdfFileKey,
          documentFileHash: pdfFileHash,
          documentVersion: version,
        },
      });
    });
    return { version, pdfFileKey, pdfFileHash, pdfSizeBytes: buffer.length };
  }

  private shouldUseBilingualContent(
    template: { type: PrismaContractType; bilingualContent?: string | null },
    owner: OwnerContractData | null,
    opts: { bilingual?: boolean; locale?: 'vi' | 'vi-en' },
  ): boolean {
    if (template.type !== PrismaContractType.SOURCING) return false;
    if (!template.bilingualContent || template.bilingualContent.trim().length === 0) return false;
    if (opts.bilingual === false || opts.locale === 'vi') return false;
    if (opts.bilingual === true || opts.locale === 'vi-en') return true;
    const country = owner?.supplierCountry?.trim().toUpperCase();
    return Boolean(country && country !== 'VN');
  }

  private async nextVersion(contractId: string): Promise<number> {
    const max = await this.prisma.contractVersion.aggregate({
      where: { contractId },
      _max: { version: true },
    });
    return (max._max.version ?? 0) + 1;
  }

  private async buildContractVariables(
    contract: Contract & { parties: ContractParty[] },
    _owner: OwnerContractData | null | undefined,
    _templateId?: string,
  ): Promise<ContractVariables> {
    const base: ContractVariables = {
      signedDate: formatDateVn(new Date()),
      contractNo: contract.providerRef ?? contract.id,
      valueAmount: formatVnd(Number(contract.valueAmount)),
      currency: contract.currency,
      riskWarning: DEFAULT_RISK_WARNING,
    };
    let owner: OwnerContractData | null = _owner ?? null;
    if (!owner) {
      try {
        owner = await this.loadOwnerContractData(contract.ownerType, contract.ownerId);
      } catch {
        owner = null;
      }
    }
    if (owner) return { ...base, ...owner.vars };

    // Legacy/test contracts have no owner row. Fill from the party snapshot so
    // the PDF still renders rather than failing the send.
    const buyer = contract.parties.find((party) => ['buyer', 'retailer'].includes(party.role));
    const supplier = contract.parties.find((party) => party.role === 'supplier');
    return {
      ...base,
      buyerName: buyer?.displayName ?? '',
      buyerTaxId: buyer?.documentNumber ?? '',
      buyerAddress: buyer?.contactAddress ?? '',
      buyerRepresentative: buyer?.displayName ?? '',
      retailerName: buyer?.displayName ?? '',
      retailerTaxId: buyer?.documentNumber ?? '',
      participantName: buyer?.displayName ?? '',
      participantId: buyer?.userId ?? '',
      supplierName: supplier?.displayName ?? '',
      supplierCountry: '',
      supplierAddress: supplier?.contactAddress ?? '',
      supplierContact: [supplier?.contactPhone, supplier?.contactEmail].filter(Boolean).join(' · '),
      productName: 'Hàng hóa theo thỏa thuận',
      productSpec: '',
      quantity: '',
      unitPrice: '',
      totalAmount: formatVnd(Number(contract.valueAmount)),
      deliveryTerms: 'Theo thỏa thuận của các bên',
      paymentTerms: 'Theo thỏa thuận của các bên',
    };
  }

  private decryptOrderDocument(encrypted: string | null): string | null {
    if (!encrypted) return null;
    try {
      return decryptAesGcm(encrypted, this.config.get<string>('encryption.key', ''));
    } catch {
      return null;
    }
  }

  private async loadOwnerContractData(
    ownerType: string,
    ownerId: string,
  ): Promise<OwnerContractData> {
    if (ownerType === 'sourcing_order') {
      const order = await this.prisma.order.findUnique({
        where: { id: ownerId },
        include: {
          supplier: true,
          LockedTerms: true,
          selectedQuote: true,
          sourcingRequest: { select: { title: true, quantity: true } },
        },
      });
      if (!order) {
        throw new NotFoundException({
          code: ErrorCode.NotFound,
          message: 'Không tìm thấy đơn hàng.',
        });
      }
      const info = await this.prisma.orderCustomerInfo.findUnique({ where: { orderId: ownerId } });
      if (!info) {
        throw this.conflict(
          'CUSTOMER_INFO_REQUIRED',
          'Đơn hàng chưa có thông tin pháp lý khách hàng để lập hợp đồng.',
        );
      }
      const terms = (order.LockedTerms?.terms ?? {}) as Record<string, unknown>;
      const selectedSupplier =
        order.LockedTerms && order.sourcingRequestId
          ? await this.prisma.sourcingOptionProposal.findFirst({
              where: { requestId: order.sourcingRequestId, status: 'SELECTED' },
              select: {
                warehouseSupplier: {
                  select: { legalNameZh: true, province: true, city: true },
                },
              },
            })
          : null;
      const supplierName = selectedSupplier?.warehouseSupplier?.legalNameZh ?? order.supplier.name;
      const supplierAddress =
        order.supplier.address ??
        ([selectedSupplier?.warehouseSupplier?.province, selectedSupplier?.warehouseSupplier?.city]
          .filter(Boolean)
          .join(', ') ||
          order.supplier.province ||
          '');
      const price = (terms.price ?? {}) as Record<string, unknown>;
      const quantity =
        Number(price.quantity ?? order.sourcingRequest?.quantity ?? terms.quantity ?? 1) || 1;
      const total = Number(order.totalAmount);
      const unitPrice =
        Number(price.unitPrice ?? order.selectedQuote?.unitPrice ?? total / quantity) || 0;
      const priceFormatter = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });
      const supplierContact = [order.supplier.contactName, order.supplier.contactPhone]
        .filter(Boolean)
        .join(' · ');
      const buyerDocument = info.taxId ?? this.decryptOrderDocument(info.cccdNumberEnc);
      const baseSpec = String(terms.specification ?? terms.spec ?? '').trim();
      const customSpecsList = Array.isArray(terms.customSpecs)
        ? (terms.customSpecs as Array<{ name?: unknown; value?: unknown }>)
            .filter(
              (item) =>
                item &&
                typeof item === 'object' &&
                typeof item.name === 'string' &&
                typeof item.value === 'string' &&
                item.name.trim().length > 0 &&
                item.value.trim().length > 0,
            )
            .map((item) => `${String(item.name).trim()}: ${String(item.value).trim()}`)
        : [];
      const extraSpecs = customSpecsList.filter((pair) => !baseSpec.includes(pair));
      const extraDetails = [
        ['unit', 'Đơn vị / Unit'],
        ['packaging', 'Đóng gói / Packaging'],
        ['qc', 'Kiểm hàng / Inspection'],
        ['claims', 'Khiếu nại / Claims'],
        ['specialConditions', 'Điều kiện đặc thù / Additional conditions'],
      ].flatMap(([key, label]) =>
        typeof terms[key] === 'string' && terms[key] ? [label + ' — ' + terms[key]] : [],
      );
      const paymentDetails = [terms.paymentTerms];
      if (terms.depositPercent != null && order.depositAmount != null) {
        paymentDetails.push(
          'Đặt cọc / Deposit (' +
            terms.depositPercent +
            '%) ' +
            order.depositAmount.toFixed(2) +
            ' ' +
            order.currency,
          'Còn lại / Balance ' +
            order.totalAmount.minus(order.depositAmount).toFixed(2) +
            ' ' +
            order.currency,
        );
      }
      const mergedProductSpec = [baseSpec, ...extraSpecs, ...extraDetails]
        .filter(Boolean)
        .join('; ');
      return {
        templateType: PrismaContractType.SOURCING,
        valueAmount: order.totalAmount,
        currency: order.currency,
        supplierCountry: order.supplier.country,
        vars: {
          buyerName: info.legalName,
          buyerTaxId: buyerDocument ?? '',
          buyerAddress: info.address,
          buyerRepresentative: info.representativeName ?? info.legalName,
          supplierName,
          supplierCountry: order.supplier.country,
          supplierAddress,
          supplierContact,
          productName: String(
            terms.productName ?? order.sourcingRequest?.title ?? `Đơn hàng ${order.orderNo}`,
          ),
          productSpec: mergedProductSpec,
          quantity,
          unitPrice: priceFormatter.format(unitPrice),
          totalAmount: priceFormatter.format(total),
          currency: order.currency,
          deliveryTerms: String(
            [
              terms.deliveryTerms ?? order.selectedQuote?.deliveryTerms,
              terms.sampleSchedule && 'Giao mẫu / Samples — ' + terms.sampleSchedule,
              terms.productionSchedule && 'Sản xuất / Production — ' + terms.productionSchedule,
            ]
              .filter(Boolean)
              .join('; ') || 'Theo thỏa thuận',
          ),
          paymentTerms: paymentDetails.filter(Boolean).join('; ') || 'Theo thỏa thuận của các bên',
          riskWarning: DEFAULT_RISK_WARNING,
        },
        parties: [
          {
            role: 'buyer',
            displayName: info.legalName,
            userId: order.buyerId,
            partyType: info.orgType === 'COMPANY' ? 'organization' : 'individual',
            documentNumber: buyerDocument ?? undefined,
            contactAddress: info.address,
            signOrder: 1,
          },
          {
            role: 'supplier',
            displayName: supplierName,
            partyType: 'organization',
            contactAddress: supplierAddress || undefined,
            contactPhone: order.supplier.contactPhone ?? undefined,
            signOrder: 2,
          },
          { role: 'cvc', displayName: 'Công ty TNHH CVC', signOrder: 3 },
        ],
      };
    }

    if (ownerType === 'participation') {
      const participation = await this.prisma.participation.findUnique({
        where: { id: ownerId },
        include: { user: { include: { profile: true } }, campaign: true },
      });
      if (!participation) {
        throw new NotFoundException({
          code: ErrorCode.NotFound,
          message: 'Không tìm thấy lượt tham gia.',
        });
      }
      const paymentDueDays = await this.settings.get<number>('campaigns.paymentDueDays');
      const unitPrice = Number(participation.campaign.costPrice);
      const total = unitPrice * participation.unitsBought;
      return {
        templateType: PrismaContractType.PARTICIPATION,
        valueAmount: total,
        currency: participation.currency,
        vars: {
          participantName: participation.user.profile?.displayName ?? participation.user.email,
          participantId: participation.userId,
          participantTaxId: participation.user.profile?.taxId ?? '',
          campaignId: participation.campaignId,
          campaignName: participation.campaign.name,
          units: participation.unitsBought,
          unitPrice: formatVnd(unitPrice),
          totalAmount: formatVnd(total),
          currency: participation.currency,
          paymentDueDays: paymentDueDays && paymentDueDays > 0 ? paymentDueDays : 3,
          returnAfterDays: participation.campaign.returnAfterDays,
          returnBonusPercent: (Number(participation.campaign.returnBonusRate) * 100)
            .toFixed(2)
            .replace(/\.00$/, ''),
          riskWarning: DEFAULT_RISK_WARNING,
        },
        parties: [
          {
            role: 'buyer',
            displayName: participation.user.profile?.displayName ?? participation.user.email,
            userId: participation.userId,
            partyType:
              participation.user.profile?.orgType === 'COMPANY' ? 'organization' : 'individual',
            documentNumber: participation.user.profile?.taxId ?? undefined,
            signOrder: 1,
          },
          { role: 'cvc', displayName: 'Công ty TNHH CVC', signOrder: 2 },
        ],
      };
    }

    if (ownerType === 'retail_registration') {
      const registration = await this.prisma.retailRegistration.findUnique({
        where: { id: ownerId },
        include: {
          user: { include: { profile: true } },
          store: true,
          listing: { include: { product: true } },
        },
      });
      if (!registration) {
        throw new NotFoundException({
          code: ErrorCode.NotFound,
          message: 'Không tìm thấy đăng ký nhận bán.',
        });
      }
      const reconciliationDays = await this.settings.get<number>('retail.reconciliationDays');
      const salePrice = Number(registration.salePrice);
      const unitShare = Number(registration.retailerShareAmount);
      const total = salePrice * registration.quantity;
      const depositAmount = Number(registration.depositAmount);
      const depositClause = registration.depositRequired
        ? `Bên B đặt cọc ${formatVnd(depositAmount)} ${registration.currency} cho ${registration.quantity} đơn vị hàng nhận bán. Khoản đặt cọc được xử lý theo quy định của CVC khi đăng ký chấm dứt hoặc hàng bị hư hỏng do lỗi của Bên B.`
        : 'Đăng ký này không yêu cầu đặt cọc.';
      return {
        templateType: PrismaContractType.RETAIL,
        valueAmount: total,
        currency: registration.currency,
        vars: {
          retailerName: registration.user.profile?.displayName ?? registration.user.email,
          retailerId: registration.userId,
          retailerTaxId: registration.user.profile?.taxId ?? '',
          storeName: registration.store.name,
          productName: registration.listing.product.name,
          productSku: registration.listing.product.sku,
          quantity: registration.quantity,
          salePrice: formatVnd(salePrice),
          currency: registration.currency,
          unitRetailerShare: formatVnd(unitShare),
          totalRetailerShare: formatVnd(unitShare * registration.quantity),
          reconciliationDays:
            reconciliationDays && reconciliationDays > 0 ? reconciliationDays : 30,
          depositClause,
          riskWarning: DEFAULT_RISK_WARNING,
        },
        parties: [
          {
            role: 'retailer',
            displayName: registration.user.profile?.displayName ?? registration.user.email,
            userId: registration.userId,
            partyType:
              registration.user.profile?.orgType === 'COMPANY' ? 'organization' : 'individual',
            documentNumber: registration.user.profile?.taxId ?? undefined,
            signOrder: 1,
          },
          { role: 'cvc', displayName: 'Công ty TNHH CVC', signOrder: 2 },
        ],
      };
    }

    throw this.badRequest('CONTRACT_OWNER_UNSUPPORTED', `Loại hồ sơ "${ownerType}" chưa hỗ trợ.`);
  }

  private async assertUniquePartyDocuments(
    contract: Contract & { parties: ContractParty[] },
  ): Promise<void> {
    const seen = new Map<string, string>();
    for (const party of contract.parties) {
      const documentNumber = normalizeDocument(party.documentNumber ?? party.taxCode ?? '');
      if (!documentNumber) continue;
      const existing = seen.get(documentNumber);
      if (existing) {
        throw this.badRequest(
          'CONTRACT_DUPLICATE_DOCUMENT',
          `Số giấy tờ/MST "${documentNumber}" đang dùng cho hai bên ký.`,
        );
      }
      seen.set(documentNumber, party.id);
    }
  }

  private assertCanSignNow(
    contract: Contract & { parties: ContractParty[] },
    party: ContractParty,
  ): void {
    if (party.signStatus === 'SIGNED' || party.confirmedAt) return;
    const blockers = contract.parties.filter(
      (row) =>
        row.id !== party.id &&
        row.signOrder < party.signOrder &&
        row.signStatus !== 'SIGNED' &&
        !row.confirmedAt,
    );
    if (blockers.length > 0) {
      throw this.conflict(
        'CONTRACT_SIGN_ORDER',
        `Cần bên "${blockers[0].displayName}" ký trước (thứ tự ${blockers[0].signOrder}).`,
      );
    }
  }

  // ---- P5.5 reminders + expiry -------------------------------------------

  async remindUnsignedParties(now = new Date()): Promise<{ reminded: number }> {
    const intervalDays = await this.settings.get<number>('contracts.reminderIntervalDays');
    const maxCount = await this.settings.get<number>('contracts.reminderMaxCount');
    const staleBefore = new Date(now.getTime() - (intervalDays || 3) * 86_400_000);
    const candidates = await this.prisma.contract.findMany({
      where: {
        status: { in: ['PENDING_SIGNATURE', 'PARTIALLY_SIGNED'] },
        expiresAt: { gt: now },
        reminderCount: { lt: maxCount || 5 },
        OR: [{ lastReminderAt: null }, { lastReminderAt: { lt: staleBefore } }],
      },
      include: CONTRACT_INCLUDE,
      take: 200,
    });
    let reminded = 0;
    for (const contract of candidates) {
      const pending = contract.parties.filter(
        (party) => !party.confirmedAt && party.signStatus !== 'SIGNED',
      );
      if (pending.length === 0) continue;
      const data = {
        contractId: contract.id,
        contractName: contract.template.title,
        contractCode: contract.providerContractCode ?? contract.providerRef ?? '',
        expiresAt: contract.expiresAt ? formatDateVn(contract.expiresAt) : '',
      };
      for (const party of pending) {
        if (party.userId) {
          await this.notifications.emit('contract.reminder', party.userId, data).catch((error) => {
            this.logger.warn(
              { contractId: contract.id, partyId: party.id, err: String(error) },
              'contract reminder failed',
            );
          });
        } else if (party.contactEmail) {
          await this.notifications
            .emitToEmail(party.contactEmail, 'contract.reminder', data)
            .catch((error) => {
              this.logger.warn(
                { contractId: contract.id, partyId: party.id, err: String(error) },
                'contract reminder email failed',
              );
            });
        }
      }
      await this.prisma.contract.update({
        where: { id: contract.id },
        data: { reminderCount: { increment: 1 }, lastReminderAt: now },
      });
      reminded += 1;
    }
    return { reminded };
  }

  async expireDue(now = new Date()): Promise<{ expired: number }> {
    const due = await this.prisma.contract.findMany({
      where: {
        status: { in: ['PENDING_SIGNATURE', 'PARTIALLY_SIGNED'] },
        expiresAt: { lt: now },
        expiredAt: null,
      },
      select: { id: true },
      take: 200,
    });
    let expired = 0;
    for (const row of due) {
      if (await this.expireOne(row.id, now)) expired += 1;
    }
    if (expired > 0) this.logger.log({ expired }, 'contracts expired');
    return { expired };
  }

  private async expireOne(contractId: string, now: Date): Promise<boolean> {
    const contract = await this.loadContract(contractId);
    if (isTerminalContractStatus(contract.status)) return false;
    const changed = await this.prisma.contract.updateMany({
      where: {
        id: contract.id,
        status: { in: ['PENDING_SIGNATURE', 'PARTIALLY_SIGNED'] },
        expiredAt: null,
      },
      data: { status: 'EXPIRED', expiredAt: now },
    });
    if (changed.count === 0) return false;
    await this.rollbackOwner(contract, now);
    await this.audit.log({
      actorId: 'system',
      actorRole: 'system',
      action: 'contract.expired',
      entityType: 'contract',
      entityId: contract.id,
      after: {
        ownerType: contract.ownerType,
        ownerId: contract.ownerId,
        expiresAt: contract.expiresAt,
      },
    });
    await this.notifyParties(contract, 'contract.expired', {
      contractId: contract.id,
      contractName: contract.template.title,
      contractCode: contract.providerContractCode ?? contract.providerRef ?? '',
    });
    await this.notifyAdmins('contract.expired', {
      contractId: contract.id,
      contractName: contract.template.title,
      contractCode: contract.providerContractCode ?? contract.providerRef ?? '',
    });
    return true;
  }

  // P5.8 / B4: advance owner state (participation / retail_registration) once
  // the Contract reaches SIGNED under either `manual` or `vcontract` driver.
  private async advanceOwnerOnSigned(
    contract: Contract & { parties: ContractParty[] },
    now: Date,
  ): Promise<void> {
    if (contract.ownerType === 'participation') {
      const participation = await this.prisma.participation.findUnique({
        where: { id: contract.ownerId },
        include: { campaign: true },
      });
      if (!participation || participation.status !== 'PENDING_SIGN') return;
      const dueDaysRaw = await this.settings.get<number>('campaigns.paymentDueDays');
      const paymentDueDays = dueDaysRaw && dueDaysRaw > 0 ? dueDaysRaw : 3;
      const payDueAt = new Date(now.getTime() + paymentDueDays * 86_400_000);
      const payable = Number(participation.campaign.costPrice) * participation.unitsBought;

      const changed = await this.prisma.participation.updateMany({
        where: { id: participation.id, status: 'PENDING_SIGN' },
        data: { status: 'PENDING_PAYMENT', signedAt: now, payDueAt },
      });
      if (changed.count > 0) {
        await this.prisma.campaignStageLog
          .create({
            data: {
              campaignId: participation.campaignId,
              stage: participation.campaign.stage,
              actorId: participation.userId,
              note: `Hợp đồng ${contract.providerRef ?? contract.id} đã ký hoàn tất; mở cửa sổ thanh toán đến ${formatDateVn(payDueAt)}.`,
            },
          })
          .catch(() => undefined);
        await this.notifications
          .emit('participation.signed', participation.userId, {
            campaignName: participation.campaign.name,
            units: participation.unitsBought,
            amountPayable: formatVnd(payable),
            payDueDate: formatDateVn(payDueAt),
          })
          .catch(() => undefined);
      }
      return;
    }

    if (contract.ownerType === 'retail_registration') {
      const registration = await this.prisma.retailRegistration.findUnique({
        where: { id: contract.ownerId },
        include: { store: true, listing: { include: { product: true } } },
      });
      if (!registration || registration.status !== 'PENDING_SIGN') return;
      const target = registration.depositRequired ? 'PENDING_DEPOSIT' : 'ACTIVE';
      const changed = await this.prisma.retailRegistration.updateMany({
        where: { id: registration.id, status: 'PENDING_SIGN' },
        data: {
          status: target,
          signedAt: now,
          ...(target === 'ACTIVE' ? { activatedAt: now, depositPaidAt: now } : {}),
        },
      });
      if (changed.count > 0) {
        await this.audit.log({
          actorId: 'system',
          actorRole: 'system',
          action: 'retail.registration.signed',
          entityType: 'retail_registration',
          entityId: registration.id,
          before: { status: 'PENDING_SIGN' },
          after: { status: target, contractId: contract.id },
        });
        const event =
          target === 'ACTIVE' ? 'retail.registration_active' : 'retail.registration_signed';
        await this.notifications
          .emit(event, registration.userId, {
            productName: registration.listing.product.name,
            storeName: registration.store.name,
            quantity: registration.quantity,
            depositAmount: registration.depositAmount.toString(),
          })
          .catch(() => undefined);
      }
    }
  }

  // Owner-specific rollback after the signing window closes. The service is the
  // only place that knows all three owner types.
  private async rollbackOwner(
    contract: Contract & { parties: ContractParty[] },
    now: Date,
  ): Promise<void> {
    if (contract.ownerType === 'sourcing_order') {
      await this.prisma.order.updateMany({
        where: { id: contract.ownerId, status: 'CONTRACT' },
        data: { status: 'SAMPLING', stageIndex: 1 },
      });
      return;
    }
    if (contract.ownerType === 'participation') {
      await this.prisma.participation.updateMany({
        where: {
          id: contract.ownerId,
          status: { in: ['PENDING_SIGN', 'PENDING', 'PENDING_PAYMENT', 'CONFIRMED'] },
        },
        data: { status: 'EXPIRED', expiredAt: now },
      });
      return;
    }
    if (contract.ownerType === 'retail_registration') {
      const registration = await this.prisma.retailRegistration.findUnique({
        where: { id: contract.ownerId },
      });
      if (!registration) return;
      if (!['REGISTERED', 'PENDING_SIGN', 'PENDING_DEPOSIT'].includes(registration.status)) return;
      await this.prisma.$transaction(async (tx) => {
        await tx.retailRegistration.updateMany({
          where: { id: registration.id, status: registration.status },
          data: {
            status: 'REJECTED',
            rejectedAt: now,
            rejectionReason: 'Hợp đồng quá hạn ký.',
          },
        });
        if (!registration.quantityReleasedAt) {
          const released = await tx.retailRegistration.updateMany({
            where: { id: registration.id, quantityReleasedAt: null },
            data: { quantityReleasedAt: now },
          });
          if (released.count > 0) {
            await tx.resaleListing.update({
              where: { id: registration.listingId },
              data: { quantityRemaining: { increment: registration.quantity } },
            });
          }
        }
      });
    }
  }

  // P5.5 — provider signing callbacks mark the actual party, which keeps the
  // local sign order and the "who still owes a signature" reminder accurate.
  private async markSignedParty(
    contract: Contract & { parties: ContractParty[]; template: { title: string } },
    notiType?: string,
    notiStatus?: string,
  ): Promise<void> {
    if ((notiType ?? '').toUpperCase() !== 'PROCESS_NOTI') return;
    const status = (notiStatus ?? '').toUpperCase();
    const customerSigned = status === 'CUSTOMER_SIGNED';
    const partnerSigned = status === 'USER_SIGNED' || status === 'USER_APPROVED';
    if (!customerSigned && !partnerSigned) return;
    const customerRoles = ['buyer', 'retailer', 'customer'];
    const pending = contract.parties.filter((party) => {
      if (party.signStatus === 'SIGNED' || party.confirmedAt) return false;
      const isCustomer = customerRoles.includes(party.role.toLowerCase());
      return customerSigned ? isCustomer : !isCustomer;
    });
    const party = pending.sort((a, b) => a.signOrder - b.signOrder)[0];
    if (!party) return;
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.contractParty.update({
        where: { id: party.id },
        data: { signStatus: 'SIGNED' },
      });
      await tx.contractSignature.upsert({
        where: { contractId_partyId: { contractId: contract.id, partyId: party.id } },
        create: {
          contractId: contract.id,
          partyId: party.id,
          method: 'E_SIGN',
          signedAt: now,
          providerRef: contract.providerContractCode ?? null,
        },
        update: { signedAt: now, providerRef: contract.providerContractCode ?? null },
      });
    });
    await this.audit.log({
      actorId: 'system',
      actorRole: 'system',
      action: 'contract.party_signed',
      entityType: 'contract_party',
      entityId: party.id,
      after: { contractId: contract.id, notiStatus },
    });
    if (party.userId) {
      await this.notifications
        .emit('contract.party_confirmed', party.userId, {
          contractId: contract.id,
          contractName: contract.template.title,
        })
        .catch(() => undefined);
    }
  }

  private async applyStatus(
    contractId: string,
    input: {
      status: ContractStatus | null;
      providerStatus?: string | null;
      raw?: unknown;
      reason?: string;
      source: 'callback' | 'reconcile';
      notiType?: string;
      notiStatus?: string;
    },
  ): Promise<void> {
    const contract = await this.loadContract(contractId);
    if (input.notiType || input.notiStatus) {
      await this.markSignedParty(contract, input.notiType, input.notiStatus);
    }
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
        await this.advanceOwnerOnSigned(contract, contract.signedAt ?? new Date());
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
        await this.notifyParties(contract, 'contract.rejected', {
          contractId: contract.id,
          contractName: contract.template.title,
          contractCode: contract.providerContractCode ?? contract.providerRef ?? '',
          reason: input.reason,
        });
        await this.notifyAdmins('contract.rejected', {
          contractId: contract.id,
          contractName: contract.template.title,
          contractCode: contract.providerContractCode ?? contract.providerRef ?? '',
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
        await this.advanceOwnerOnSigned(contract, contract.signedAt ?? new Date());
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
      if (file.sizeBytes > 150 * 1024 * 1024) {
        throw this.badRequest('CONTRACT_FILE_TOO_LARGE', 'File hợp đồng vượt quá 150 MB.');
      }
      buffer = await this.s3.getObjectBuffer(file.bucket, file.s3Key);
    } else {
      throw this.badRequest('CONTRACT_FILE_MISSING', 'Thiếu file PDF.');
    }
    if (buffer.length === 0 || buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
      throw this.badRequest('CONTRACT_FILE_INVALID', 'File gửi lên không phải PDF hợp lệ.');
    }
    if (buffer.length > 150 * 1024 * 1024) {
      throw this.badRequest('CONTRACT_FILE_TOO_LARGE', 'File hợp đồng vượt quá 150 MB.');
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
        if (!(actor.role === 'supplier' && party.role === 'supplier')) {
          throw new ForbiddenException({
            code: ErrorCode.Forbidden,
            message: 'Bạn không phải bên ký này.',
          });
        }
      }
      return party;
    }
    const own = contract.parties.find((party) => party.userId === actor.sub);
    if (own) return own;
    if (actor.role === 'supplier') {
      const supplierParty = contract.parties.find((party) => party.role === 'supplier');
      if (supplierParty) return supplierParty;
    }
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

  private async supplierOrderIdsFor(actor: AccessPayload): Promise<string[]> {
    const account = await this.prisma.supplierAccount.findUnique({
      where: { userId: actor.sub },
      select: { supplierId: true, status: true },
    });
    if (!account || account.status !== 'ACTIVE') return [];
    const orders = await this.prisma.order.findMany({
      where: { supplierId: account.supplierId },
      select: { id: true },
    });
    return orders.map((order) => order.id);
  }

  private async assertCanView(
    actor: AccessPayload,
    contract: Contract & { parties: ContractParty[] },
  ) {
    if (this.isStaff(actor)) return;
    if (contract.parties.some((party) => party.userId === actor.sub)) return;
    if (contract.ownerType === 'sourcing_order') {
      const account = await this.prisma.supplierAccount.findUnique({
        where: { userId: actor.sub },
        select: { supplierId: true, status: true },
      });
      if (account && account.status === 'ACTIVE') {
        const order = await this.prisma.order.findUnique({
          where: { id: contract.ownerId },
          select: { supplierId: true },
        });
        if (order && order.supplierId === account.supplierId) return;
      }
    }
    throw new NotFoundException({
      code: ErrorCode.NotFound,
      message: 'Không tìm thấy hợp đồng.',
    });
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

  private assertStaff(actor: AccessPayload): void {
    if (this.isStaff(actor)) return;
    throw new ForbiddenException({
      code: ErrorCode.Forbidden,
      message: 'Chỉ admin/sales được quản lý mẫu hợp đồng.',
    });
  }

  private async notifyParties(
    contract: Contract & { parties: ContractParty[] },
    event: string,
    data: Record<string, unknown>,
  ) {
    const userIds = [
      ...new Set(contract.parties.map((party) => party.userId).filter(Boolean)),
    ] as string[];
    const externalEmails = [
      ...new Set(
        contract.parties
          .filter((party) => !party.userId && party.contactEmail)
          .map((party) => party.contactEmail as string),
      ),
    ];
    await Promise.all([
      ...userIds.map((userId) =>
        this.notifications.emit(event, userId, data).catch((error) => {
          this.logger.warn(
            { event, userId, err: error instanceof Error ? error.message : String(error) },
            'contract notification failed',
          );
        }),
      ),
      ...externalEmails.map((email) =>
        this.notifications.emitToEmail(email, event, data).catch((error) => {
          this.logger.warn(
            { event, email, err: error instanceof Error ? error.message : String(error) },
            'contract external notification failed',
          );
        }),
      ),
    ]);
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
