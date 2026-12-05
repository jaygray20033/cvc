import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Prisma, ProductStatus } from '@prisma/client';
import { z } from 'zod';

import { CatalogModule as _CatalogModule } from '../catalog/catalog.module';
import { PublicCatalogService } from '../catalog/public-catalog.service';
import { AuditService } from '../common/audit/audit.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { parseSpreadsheetBuffer } from '../reconciliation/bank-statement-parser';
import { SearchService } from '../search/search.service';

export const importEntitySchema = z.enum(['products', 'suppliers', 'stores']);
export type ImportEntity = z.infer<typeof importEntitySchema>;

export const adminBulkImportSchema = z
  .object({
    fileName: z.string().trim().min(1).max(255),
    contentBase64: z.string().optional(),
    csvText: z.string().optional(),
    dryRun: z.boolean().optional().default(false),
    onError: z.enum(['abort', 'skip']).optional().default('abort'),
  })
  .refine((v) => Boolean(v.contentBase64 || v.csvText !== undefined), {
    message: 'Cần truyền nội dung tệp qua contentBase64 hoặc csvText.',
  });

export type AdminBulkImportInput = z.infer<typeof adminBulkImportSchema>;

export interface ImportRowError {
  rowNo: number;
  field: string;
  message: string;
}

export interface ImportColumnGuide {
  name: string;
  required: boolean;
  example: string;
  description: string;
}

interface ValidatedProductRow {
  rowNo: number;
  sku: string;
  name: string;
  categoryId: string;
  categorySlug: string;
  categoryName: string;
  moq: number;
  leadTimeDays: number | null;
  priceRef: Prisma.Decimal | null;
  currency: 'VND' | 'CNY';
  status: ProductStatus;
  spec: string | null;
  supplierId: string | null;
}

interface ValidatedSupplierRow {
  rowNo: number;
  code: string;
  name: string;
  country: string;
  province: string;
  contactName: string | null;
  contactPhone: string | null;
  email: string | null;
  taxId: string | null;
  address: string | null;
  notes: string | null;
}

interface ValidatedStoreRow {
  rowNo: number;
  code: string;
  name: string;
  province: string;
  district: string | null;
  address: string;
  phone: string | null;
  ownerId: string | null;
  ownerEmail: string | null;
  isActive: boolean;
}

const SKU_RE = /^CVC-[A-Z0-9][A-Z0-9-]{0,23}$/;
const CODE_RE = /^[A-Z0-9][A-Z0-9_-]{1,63}$/;
const STORE_CODE_RE = /^[A-Z0-9][A-Z0-9_-]{1,31}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[+0-9 ()-]{7,32}$/;

function normalizeHeader(value: string): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

const COLUMN_GUIDES: Record<ImportEntity, ImportColumnGuide[]> = {
  products: [
    {
      name: 'sku',
      required: true,
      example: 'CVC-BAG-001',
      description: 'Mã SKU duy nhất theo chuẩn CVC-XXX (chữ hoa, số, gạch ngang).',
    },
    {
      name: 'name',
      required: true,
      example: 'Túi vải canvas định lượng 340gsm',
      description: 'Tên thương mại hiển thị trên danh mục công khai.',
    },
    {
      name: 'categorySlug',
      required: true,
      example: 'bao-bi',
      description: 'Slug danh mục đang hoạt động trên hệ thống.',
    },
    {
      name: 'moq',
      required: true,
      example: '500',
      description: 'Số lượng đặt tối thiểu (số nguyên dương >= 1).',
    },
    {
      name: 'leadTimeDays',
      required: false,
      example: '18',
      description: 'Số ngày sản xuất dự kiến (1 - 365).',
    },
    {
      name: 'priceRef',
      required: false,
      example: '14.5',
      description: 'Giá tham chiếu nội bộ (>= 0, không hiển thị công khai).',
    },
    {
      name: 'currency',
      required: false,
      example: 'CNY',
      description: 'Đơn vị tiền tệ giá tham chiếu: CNY hoặc VND.',
    },
    {
      name: 'status',
      required: false,
      example: 'PUBLISHED',
      description: 'Trạng thái: DRAFT, PUBLISHED hoặc ARCHIVED.',
    },
    {
      name: 'spec',
      required: false,
      example: 'Vải canvas mộc 340gsm • Quai dệt 3cm • In lụa 2 màu',
      description: 'Tóm tắt thông số kỹ thuật (tối đa 500 ký tự).',
    },
    {
      name: 'supplierCode',
      required: false,
      example: 'SUP-GZ-01',
      description: 'Mã nhà cung cấp liên kết (tùy chọn).',
    },
  ],
  suppliers: [
    {
      name: 'code',
      required: true,
      example: 'SUP-GZ-01',
      description: 'Mã định danh tự nhiên của nhà cung cấp (dùng để cập nhật lặp lại).',
    },
    {
      name: 'name',
      required: true,
      example: 'Guangzhou Eco Packaging Co., Ltd.',
      description: 'Tên pháp lý / tên xưởng nhà cung cấp.',
    },
    {
      name: 'country',
      required: false,
      example: 'CN',
      description: 'Mã quốc gia ISO 2 ký tự (mặc định CN, hoặc VN).',
    },
    {
      name: 'province',
      required: true,
      example: 'Quảng Châu',
      description: 'Tỉnh / thành phố đặt nhà máy hoặc trụ sở.',
    },
    {
      name: 'contactName',
      required: false,
      example: 'Trần Minh Quân',
      description: 'Họ tên đầu mối liên hệ của xưởng.',
    },
    {
      name: 'contactPhone',
      required: false,
      example: '+8613800138111',
      description: 'Số điện thoại liên hệ hợp lệ.',
    },
    {
      name: 'email',
      required: false,
      example: 'sales@ecopack-gz.example',
      description: 'Địa chỉ email liên hệ của nhà cung cấp (kiểm tra định dạng).',
    },
    {
      name: 'taxId',
      required: false,
      example: '91440101MA59ABCDEF',
      description: 'Mã số thuế / mã tín dụng xã hội thống nhất.',
    },
    {
      name: 'address',
      required: false,
      example: 'KCN Bạch Vân, Quảng Châu',
      description: 'Địa chỉ nhà máy chi tiết.',
    },
  ],
  stores: [
    {
      name: 'code',
      required: true,
      example: 'ST-HCM-01',
      description: 'Mã điểm bán duy nhất (dùng để cập nhật lặp lại).',
    },
    {
      name: 'name',
      required: true,
      example: 'Cửa hàng Tiện ích An Phú',
      description: 'Tên điểm bán nhận hàng bán giùm.',
    },
    {
      name: 'province',
      required: true,
      example: 'TP. Hồ Chí Minh',
      description: 'Tỉnh / thành phố của điểm bán.',
    },
    {
      name: 'district',
      required: false,
      example: 'Quận 7',
      description: 'Quận / huyện của điểm bán.',
    },
    {
      name: 'address',
      required: true,
      example: '88 Nguyễn Lương Bằng, Phú Mỹ Hưng',
      description: 'Địa chỉ mặt bằng điểm bán chi tiết.',
    },
    {
      name: 'phone',
      required: false,
      example: '0909123456',
      description: 'Số điện thoại liên hệ tại cửa hàng.',
    },
    {
      name: 'ownerEmail',
      required: false,
      example: 'retailer@cvc.vn',
      description: 'Email tài khoản chủ điểm bán trên hệ thống (nếu đã tạo).',
    },
    {
      name: 'isActive',
      required: false,
      example: 'true',
      description: 'Trạng thái hoạt động (true / false, mặc định true).',
    },
  ],
};

const HEADER_ALIASES: Record<ImportEntity, Record<string, string[]>> = {
  products: {
    sku: ['sku', 'masp', 'masanpham'],
    name: ['name', 'ten', 'tensp', 'tensanpham'],
    categorySlug: ['categoryslug', 'category', 'danhmuc', 'slugdanhmuc', 'madanhmuc'],
    moq: ['moq', 'soluongtoithieu'],
    leadTimeDays: ['leadtimedays', 'leadtime', 'thoigiansanxuat', 'songaysanxuat'],
    priceRef: ['priceref', 'price', 'giathamkhao', 'dongia'],
    currency: ['currency', 'tiente', 'loaitien'],
    status: ['status', 'trangthai'],
    spec: ['spec', 'quycach', 'thongso', 'mota'],
    supplierCode: ['suppliercode', 'mancc', 'nhacungcap'],
  },
  suppliers: {
    code: ['code', 'mancc', 'manhacungcap', 'businessregno', 'ma'],
    name: ['name', 'ten', 'tenncc', 'tennhacungcap'],
    country: ['country', 'quocgia'],
    province: ['province', 'tinh', 'tinhthanh'],
    contactName: ['contactname', 'nguoilienhe'],
    contactPhone: ['contactphone', 'phone', 'sdt', 'sodienthoai'],
    email: ['email', 'contactemail', 'thu'],
    taxId: ['taxid', 'mst', 'masothue'],
    address: ['address', 'diachi'],
    notes: ['notes', 'note', 'ghichu'],
  },
  stores: {
    code: ['code', 'storecode', 'madiemban', 'macuahang', 'ma'],
    name: ['name', 'storename', 'ten', 'tendiemban', 'tencuahang'],
    province: ['province', 'tinh', 'tinhthanh', 'city'],
    district: ['district', 'quan', 'quanhuyen'],
    address: ['address', 'diachi'],
    phone: ['phone', 'sdt', 'sodienthoai'],
    ownerEmail: ['owneremail', 'email', 'chudiemban'],
    isActive: ['isactive', 'active', 'kichhoat', 'trangthai'],
  },
};

function csvEscape(val: string): string {
  if (/[",\r\n]/.test(val)) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

@Injectable()
export class AdminImportService {
  private readonly logger = new Logger(AdminImportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly publicCatalog: PublicCatalogService,
    private readonly search: SearchService,
  ) {}

  getTemplate(entity: ImportEntity) {
    const columns = COLUMN_GUIDES[entity];
    const headerLine = columns.map((c) => c.name).join(',');
    const sampleLine = columns.map((c) => csvEscape(c.example)).join(',');
    const csvText = `${headerLine}\n${sampleLine}\n`;
    return {
      entity,
      fileName: `cvc-import-${entity}-template.csv`,
      columns,
      csvText,
    };
  }

  async importEntity(actor: AccessPayload, entity: ImportEntity, input: AdminBulkImportInput) {
    const buffer = this.decodePayloadBuffer(input);
    let table: string[][];
    try {
      table = parseSpreadsheetBuffer(buffer, input.fileName);
    } catch (error) {
      throw new BadRequestException({
        code: 'IMPORT_PARSE_FAILED',
        message: `Không đọc được tệp bảng tính (${error instanceof Error ? error.message : 'định dạng không hợp lệ'}).`,
      });
    }

    const headerRowIndex = table.findIndex((row) =>
      row.some((cell) => String(cell ?? '').trim().length > 0),
    );
    if (headerRowIndex < 0) {
      throw new BadRequestException({
        code: 'IMPORT_EMPTY_FILE',
        message: 'Tệp tải lên không có dòng tiêu đề hoặc dữ liệu.',
      });
    }

    const rawHeaders = table[headerRowIndex].map((c) => normalizeHeader(c));
    const colMap = this.mapColumns(entity, rawHeaders);

    const dataRows: Array<{ rowNo: number; cells: string[] }> = [];
    for (let idx = headerRowIndex + 1; idx < table.length; idx += 1) {
      const cells = table[idx];
      if (!cells || cells.every((c) => String(c ?? '').trim() === '')) continue;
      dataRows.push({ rowNo: idx + 1, cells });
    }

    if (dataRows.length === 0) {
      throw new BadRequestException({
        code: 'IMPORT_NO_DATA_ROWS',
        message: 'Tệp chỉ có tiêu đề, chưa có dòng dữ liệu nào để import.',
      });
    }
    if (dataRows.length > 5000) {
      throw new BadRequestException({
        code: 'IMPORT_TOO_MANY_ROWS',
        message: 'Mỗi lần import tối đa 5.000 dòng để bảo đảm an toàn giao dịch.',
      });
    }

    if (entity === 'products') {
      return this.processProducts(actor, input, colMap, dataRows);
    }
    if (entity === 'suppliers') {
      return this.processSuppliers(actor, input, colMap, dataRows);
    }
    return this.processStores(actor, input, colMap, dataRows);
  }

  private decodePayloadBuffer(input: AdminBulkImportInput): Buffer {
    if (input.contentBase64) {
      const cleaned = input.contentBase64.includes(',')
        ? input.contentBase64.slice(input.contentBase64.indexOf(',') + 1)
        : input.contentBase64;
      return Buffer.from(cleaned.trim(), 'base64');
    }
    return Buffer.from(input.csvText ?? '', 'utf8');
  }

  private mapColumns(entity: ImportEntity, normalizedHeaders: string[]): Record<string, number> {
    const aliases = HEADER_ALIASES[entity];
    const result: Record<string, number> = {};
    const used = new Set<number>();

    for (const [field, names] of Object.entries(aliases)) {
      let idx = -1;
      for (const candidate of names) {
        const found = normalizedHeaders.findIndex((h, i) => !used.has(i) && h === candidate);
        if (found >= 0) {
          idx = found;
          break;
        }
      }
      if (idx >= 0) {
        used.add(idx);
        result[field] = idx;
      } else {
        result[field] = -1;
      }
    }
    return result;
  }

  private cell(cells: string[], colIndex: number): string {
    if (colIndex < 0) return '';
    return String(cells[colIndex] ?? '').trim();
  }

  // ------------------------------------------------------------------ products

  private async processProducts(
    actor: AccessPayload,
    input: AdminBulkImportInput,
    colMap: Record<string, number>,
    dataRows: Array<{ rowNo: number; cells: string[] }>,
  ) {
    const categories = await this.prisma.category.findMany({
      where: { deletedAt: null },
      select: { id: true, slug: true, name: true },
    });
    const catBySlug = new Map(categories.map((c) => [c.slug.toLowerCase(), c]));

    const suppliers = await this.prisma.supplier.findMany({
      where: { deletedAt: null },
      select: { id: true, businessRegNo: true, name: true },
    });
    const supByKey = new Map<string, string>();
    for (const s of suppliers) {
      if (s.businessRegNo) supByKey.set(s.businessRegNo.toUpperCase(), s.id);
      supByKey.set(s.name.toLowerCase(), s.id);
    }

    const errors: ImportRowError[] = [];
    const valid: ValidatedProductRow[] = [];
    const seenSkus = new Set<string>();

    for (const { rowNo, cells } of dataRows) {
      const rowErrors: ImportRowError[] = [];
      const sku = this.cell(cells, colMap.sku).toUpperCase();
      const name = this.cell(cells, colMap.name);
      const categorySlugRaw = this.cell(cells, colMap.categorySlug).toLowerCase();
      const moqRaw = this.cell(cells, colMap.moq);
      const leadRaw = this.cell(cells, colMap.leadTimeDays);
      const priceRaw = this.cell(cells, colMap.priceRef);
      const currencyRaw = (this.cell(cells, colMap.currency) || 'CNY').toUpperCase();
      const statusRaw = (this.cell(cells, colMap.status) || 'PUBLISHED').toUpperCase();
      const specRaw = this.cell(cells, colMap.spec);
      const supplierCodeRaw = this.cell(cells, colMap.supplierCode);

      if (!sku) {
        rowErrors.push({ rowNo, field: 'sku', message: 'Thiếu mã SKU sản phẩm.' });
      } else if (!SKU_RE.test(sku)) {
        rowErrors.push({
          rowNo,
          field: 'sku',
          message: `SKU "${sku}" không đúng định dạng CVC-XXX (chữ hoa, số, gạch ngang).`,
        });
      } else if (seenSkus.has(sku)) {
        rowErrors.push({
          rowNo,
          field: 'sku',
          message: `SKU "${sku}" bị trùng lặp ngay trong tệp tải lên.`,
        });
      }

      if (!name) {
        rowErrors.push({ rowNo, field: 'name', message: 'Thiếu tên sản phẩm.' });
      } else if (name.length > 200) {
        rowErrors.push({
          rowNo,
          field: 'name',
          message: 'Tên sản phẩm vượt quá 200 ký tự.',
        });
      }

      const cat = categorySlugRaw ? catBySlug.get(categorySlugRaw) : undefined;
      if (!categorySlugRaw) {
        rowErrors.push({ rowNo, field: 'categorySlug', message: 'Thiếu slug danh mục sản phẩm.' });
      } else if (!cat) {
        rowErrors.push({
          rowNo,
          field: 'categorySlug',
          message: `Danh mục "${categorySlugRaw}" không tồn tại trong hệ thống.`,
        });
      }

      const moqNum = Number(moqRaw);
      if (!moqRaw || !Number.isInteger(moqNum) || moqNum < 1 || moqNum > 1_000_000) {
        rowErrors.push({
          rowNo,
          field: 'moq',
          message: 'MOQ phải là số nguyên dương từ 1 đến 1.000.000.',
        });
      }

      let leadTimeDays: number | null = null;
      if (leadRaw) {
        const leadNum = Number(leadRaw);
        if (!Number.isInteger(leadNum) || leadNum < 1 || leadNum > 365) {
          rowErrors.push({
            rowNo,
            field: 'leadTimeDays',
            message: 'Thời gian sản xuất (leadTimeDays) phải là số nguyên từ 1 đến 365 ngày.',
          });
        } else {
          leadTimeDays = leadNum;
        }
      }

      let priceRef: Prisma.Decimal | null = null;
      if (priceRaw) {
        const normalizedPrice = priceRaw.replace(/,/g, '').trim();
        const priceNum = Number(normalizedPrice);
        if (!Number.isFinite(priceNum) || priceNum < 0) {
          rowErrors.push({
            rowNo,
            field: 'priceRef',
            message: 'Giá tham chiếu (priceRef) không hợp lệ hoặc bị âm.',
          });
        } else {
          priceRef = new Prisma.Decimal(normalizedPrice);
        }
      }

      if (currencyRaw !== 'VND' && currencyRaw !== 'CNY') {
        rowErrors.push({
          rowNo,
          field: 'currency',
          message: `Đơn vị tiền tệ "${currencyRaw}" không hợp lệ (chỉ nhận VND hoặc CNY).`,
        });
      }

      if (!['DRAFT', 'PUBLISHED', 'ARCHIVED'].includes(statusRaw)) {
        rowErrors.push({
          rowNo,
          field: 'status',
          message: `Trạng thái "${statusRaw}" không hợp lệ (DRAFT, PUBLISHED, ARCHIVED).`,
        });
      }

      if (specRaw.length > 500) {
        rowErrors.push({
          rowNo,
          field: 'spec',
          message: 'Thông số quy cách (spec) vượt quá 500 ký tự.',
        });
      }

      let supplierId: string | null = null;
      if (supplierCodeRaw) {
        const resolved =
          supByKey.get(supplierCodeRaw.toUpperCase()) ??
          supByKey.get(supplierCodeRaw.toLowerCase()) ??
          null;
        if (!resolved) {
          rowErrors.push({
            rowNo,
            field: 'supplierCode',
            message: `Không tìm thấy nhà cung cấp có mã hoặc tên "${supplierCodeRaw}".`,
          });
        } else {
          supplierId = resolved;
        }
      }

      if (rowErrors.length > 0) {
        errors.push(...rowErrors);
      } else if (cat) {
        seenSkus.add(sku);
        valid.push({
          rowNo,
          sku,
          name,
          categoryId: cat.id,
          categorySlug: cat.slug,
          categoryName: cat.name,
          moq: moqNum,
          leadTimeDays,
          priceRef,
          currency: currencyRaw as 'VND' | 'CNY',
          status: statusRaw as ProductStatus,
          spec: specRaw || null,
          supplierId,
        });
      }
    }

    const invalidRowSet = new Set(errors.map((e) => e.rowNo));
    if (input.dryRun) {
      return {
        dryRun: true,
        entity: 'products' as const,
        totalRows: dataRows.length,
        validRows: valid.length,
        invalidRows: invalidRowSet.size,
        preview: valid.slice(0, 50).map((r) => ({
          rowNo: r.rowNo,
          key: r.sku,
          name: r.name,
          categorySlug: r.categorySlug,
          moq: r.moq,
          leadTimeDays: r.leadTimeDays,
          priceRef: r.priceRef?.toString() ?? null,
          currency: r.currency,
          status: r.status,
        })),
        errors,
      };
    }

    if (input.onError === 'abort' && errors.length > 0) {
      throw new BadRequestException({
        code: 'IMPORT_VALIDATION_FAILED',
        message: `Phát hiện ${errors.length} lỗi ở ${invalidRowSet.size} dòng dữ liệu; đã hủy toàn bộ đợt import (onError=abort).`,
        details: {
          totalRows: dataRows.length,
          validRows: valid.length,
          invalidRows: invalidRowSet.size,
          errors,
        },
      });
    }

    let created = 0;
    let updated = 0;
    const touchedIds: Array<{ id: string; row: ValidatedProductRow }> = [];

    await this.prisma.$transaction(async (tx) => {
      for (const row of valid) {
        const existing = await tx.product.findUnique({
          where: { sku: row.sku },
          select: { id: true, publishedAt: true },
        });
        const now = new Date();
        if (existing) {
          const saved = await tx.product.update({
            where: { id: existing.id },
            data: {
              name: row.name,
              categoryId: row.categoryId,
              moq: row.moq,
              leadTimeDays: row.leadTimeDays,
              priceRef: row.priceRef,
              currency: row.currency,
              status: row.status,
              spec: row.spec,
              deletedAt: null,
              publishedAt:
                row.status === 'PUBLISHED' ? (existing.publishedAt ?? now) : existing.publishedAt,
            },
          });
          updated += 1;
          touchedIds.push({ id: saved.id, row });
        } else {
          const saved = await tx.product.create({
            data: {
              sku: row.sku,
              name: row.name,
              categoryId: row.categoryId,
              moq: row.moq,
              leadTimeDays: row.leadTimeDays,
              priceRef: row.priceRef,
              currency: row.currency,
              status: row.status,
              spec: row.spec,
              publishedAt: row.status === 'PUBLISHED' ? now : null,
            },
          });
          created += 1;
          touchedIds.push({ id: saved.id, row });
        }

        const targetId = touchedIds[touchedIds.length - 1].id;
        if (row.supplierId) {
          await tx.supplierProduct.upsert({
            where: {
              supplierId_productId: {
                supplierId: row.supplierId,
                productId: targetId,
              },
            },
            update: {
              costPrice: row.priceRef ?? 0,
              currency: row.currency,
              moq: row.moq,
              approvedAt: row.status === 'PUBLISHED' ? now : null,
              storeVisible: row.status === 'PUBLISHED',
            },
            create: {
              supplierId: row.supplierId,
              productId: targetId,
              costPrice: row.priceRef ?? 0,
              currency: row.currency,
              moq: row.moq,
              approvedAt: row.status === 'PUBLISHED' ? now : null,
              storeVisible: row.status === 'PUBLISHED',
            },
          });
        }
      }
    });

    for (const item of touchedIds) {
      await this.search.upsert('product', item.id, {
        title: item.row.name,
        keywords: [item.row.categoryName, item.row.sku, item.row.spec ?? ''],
        status: item.row.status === 'PUBLISHED' ? 'published' : 'unpublished',
      });
    }
    await this.publicCatalog.bustCache();

    const skipped = invalidRowSet.size;
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'admin.bulk_import',
      entityType: 'products',
      after: {
        fileName: input.fileName,
        onError: input.onError,
        totalRows: dataRows.length,
        created,
        updated,
        skipped,
        errorCount: errors.length,
      },
    });
    this.logger.log({ entity: 'products', created, updated, skipped }, 'admin bulk import done');

    return {
      dryRun: false,
      entity: 'products' as const,
      totalRows: dataRows.length,
      created,
      updated,
      skipped,
      errors,
    };
  }

  // ----------------------------------------------------------------- suppliers

  private async processSuppliers(
    actor: AccessPayload,
    input: AdminBulkImportInput,
    colMap: Record<string, number>,
    dataRows: Array<{ rowNo: number; cells: string[] }>,
  ) {
    const errors: ImportRowError[] = [];
    const valid: ValidatedSupplierRow[] = [];
    const seenCodes = new Set<string>();

    for (const { rowNo, cells } of dataRows) {
      const rowErrors: ImportRowError[] = [];
      const code = this.cell(cells, colMap.code).toUpperCase();
      const name = this.cell(cells, colMap.name);
      const country = (this.cell(cells, colMap.country) || 'CN').toUpperCase();
      const province = this.cell(cells, colMap.province);
      const contactName = this.cell(cells, colMap.contactName);
      const contactPhone = this.cell(cells, colMap.contactPhone);
      const email = this.cell(cells, colMap.email).toLowerCase();
      const taxId = this.cell(cells, colMap.taxId);
      const address = this.cell(cells, colMap.address);
      const notes = this.cell(cells, colMap.notes);

      if (!code) {
        rowErrors.push({ rowNo, field: 'code', message: 'Thiếu mã nhà cung cấp (code).' });
      } else if (!CODE_RE.test(code)) {
        rowErrors.push({
          rowNo,
          field: 'code',
          message: `Mã nhà cung cấp "${code}" chỉ được gồm chữ cái, số, gạch ngang/dưới (2-64 ký tự).`,
        });
      } else if (seenCodes.has(code)) {
        rowErrors.push({
          rowNo,
          field: 'code',
          message: `Mã nhà cung cấp "${code}" bị trùng lặp trong cùng tệp tải lên.`,
        });
      }

      if (!name || name.length < 2) {
        rowErrors.push({ rowNo, field: 'name', message: 'Thiếu tên nhà cung cấp.' });
      } else if (name.length > 191) {
        rowErrors.push({ rowNo, field: 'name', message: 'Tên nhà cung cấp vượt quá 191 ký tự.' });
      }

      if (!/^[A-Z]{2}$/.test(country)) {
        rowErrors.push({
          rowNo,
          field: 'country',
          message: `Mã quốc gia "${country}" không hợp lệ (cần 2 ký tự ISO như CN, VN).`,
        });
      }

      if (!province || province.length < 2) {
        rowErrors.push({
          rowNo,
          field: 'province',
          message: 'Thiếu tỉnh / thành phố của nhà cung cấp.',
        });
      }

      if (contactPhone && !PHONE_RE.test(contactPhone)) {
        rowErrors.push({
          rowNo,
          field: 'contactPhone',
          message: `Số điện thoại "${contactPhone}" không hợp lệ.`,
        });
      }

      if (email && !EMAIL_RE.test(email)) {
        rowErrors.push({
          rowNo,
          field: 'email',
          message: `Địa chỉ email "${email}" không đúng định dạng.`,
        });
      }

      if (rowErrors.length > 0) {
        errors.push(...rowErrors);
      } else {
        seenCodes.add(code);
        valid.push({
          rowNo,
          code,
          name,
          country,
          province,
          contactName: contactName || null,
          contactPhone: contactPhone || null,
          email: email || null,
          taxId: taxId || null,
          address: address || null,
          notes: notes || null,
        });
      }
    }

    const invalidRowSet = new Set(errors.map((e) => e.rowNo));
    if (input.dryRun) {
      return {
        dryRun: true,
        entity: 'suppliers' as const,
        totalRows: dataRows.length,
        validRows: valid.length,
        invalidRows: invalidRowSet.size,
        preview: valid.slice(0, 50).map((r) => ({
          rowNo: r.rowNo,
          key: r.code,
          name: r.name,
          country: r.country,
          province: r.province,
          contactName: r.contactName,
          email: r.email,
        })),
        errors,
      };
    }

    if (input.onError === 'abort' && errors.length > 0) {
      throw new BadRequestException({
        code: 'IMPORT_VALIDATION_FAILED',
        message: `Phát hiện ${errors.length} lỗi ở ${invalidRowSet.size} dòng dữ liệu; đã hủy toàn bộ đợt import (onError=abort).`,
        details: {
          totalRows: dataRows.length,
          validRows: valid.length,
          invalidRows: invalidRowSet.size,
          errors,
        },
      });
    }

    let created = 0;
    let updated = 0;

    await this.prisma.$transaction(async (tx) => {
      for (const row of valid) {
        const existing = await tx.supplier.findFirst({
          where: {
            deletedAt: null,
            OR: [{ businessRegNo: row.code }, { name: row.name, businessRegNo: null }],
          },
          select: { id: true, notes: true },
        });
        const mergedNotes = row.notes
          ? row.notes
          : row.email
            ? `Email liên hệ: ${row.email}`
            : undefined;

        if (existing) {
          await tx.supplier.update({
            where: { id: existing.id },
            data: {
              businessRegNo: row.code,
              name: row.name,
              country: row.country,
              province: row.province,
              ...(row.contactName !== null ? { contactName: row.contactName } : {}),
              ...(row.contactPhone !== null ? { contactPhone: row.contactPhone } : {}),
              ...(row.taxId !== null ? { taxId: row.taxId } : {}),
              ...(row.address !== null ? { address: row.address } : {}),
              ...(mergedNotes !== undefined ? { notes: mergedNotes } : {}),
              status: 'ACTIVE',
            },
          });
          updated += 1;
        } else {
          await tx.supplier.create({
            data: {
              businessRegNo: row.code,
              name: row.name,
              country: row.country,
              province: row.province,
              contactName: row.contactName,
              contactPhone: row.contactPhone,
              taxId: row.taxId,
              address: row.address,
              notes: mergedNotes ?? null,
              status: 'ACTIVE',
            },
          });
          created += 1;
        }
      }
    });

    await this.publicCatalog.bustCache();
    const skipped = invalidRowSet.size;
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'admin.bulk_import',
      entityType: 'suppliers',
      after: {
        fileName: input.fileName,
        onError: input.onError,
        totalRows: dataRows.length,
        created,
        updated,
        skipped,
        errorCount: errors.length,
      },
    });

    return {
      dryRun: false,
      entity: 'suppliers' as const,
      totalRows: dataRows.length,
      created,
      updated,
      skipped,
      errors,
    };
  }

  // -------------------------------------------------------------------- stores

  private async processStores(
    actor: AccessPayload,
    input: AdminBulkImportInput,
    colMap: Record<string, number>,
    dataRows: Array<{ rowNo: number; cells: string[] }>,
  ) {
    const candidateEmails = [
      ...new Set(
        dataRows
          .map((r) => this.cell(r.cells, colMap.ownerEmail).toLowerCase())
          .filter((e) => e.length > 0 && EMAIL_RE.test(e)),
      ),
    ];
    const users =
      candidateEmails.length > 0
        ? await this.prisma.user.findMany({
            where: { email: { in: candidateEmails } },
            select: { id: true, email: true },
          })
        : [];
    const userByEmail = new Map(users.map((u) => [u.email.toLowerCase(), u.id]));

    const errors: ImportRowError[] = [];
    const valid: ValidatedStoreRow[] = [];
    const seenCodes = new Set<string>();

    for (const { rowNo, cells } of dataRows) {
      const rowErrors: ImportRowError[] = [];
      const code = this.cell(cells, colMap.code).toUpperCase();
      const name = this.cell(cells, colMap.name);
      const province = this.cell(cells, colMap.province);
      const district = this.cell(cells, colMap.district);
      const address = this.cell(cells, colMap.address);
      const phone = this.cell(cells, colMap.phone);
      const ownerEmail = this.cell(cells, colMap.ownerEmail).toLowerCase();
      const isActiveRaw = this.cell(cells, colMap.isActive).toLowerCase();

      if (!code) {
        rowErrors.push({ rowNo, field: 'code', message: 'Thiếu mã điểm bán (code).' });
      } else if (!STORE_CODE_RE.test(code)) {
        rowErrors.push({
          rowNo,
          field: 'code',
          message: `Mã điểm bán "${code}" không hợp lệ (2-32 ký tự chữ/số/gạch ngang).`,
        });
      } else if (seenCodes.has(code)) {
        rowErrors.push({
          rowNo,
          field: 'code',
          message: `Mã điểm bán "${code}" bị trùng lặp trong cùng tệp tải lên.`,
        });
      }

      if (!name || name.length < 2) {
        rowErrors.push({ rowNo, field: 'name', message: 'Thiếu tên điểm bán.' });
      }

      if (!province || province.length < 2) {
        rowErrors.push({
          rowNo,
          field: 'province',
          message: 'Thiếu tỉnh / thành phố của điểm bán.',
        });
      }

      if (!address || address.length < 3) {
        rowErrors.push({
          rowNo,
          field: 'address',
          message: 'Thiếu địa chỉ chi tiết của điểm bán.',
        });
      }

      if (phone && !/^[+0-9 ()-]{7,20}$/.test(phone)) {
        rowErrors.push({
          rowNo,
          field: 'phone',
          message: `Số điện thoại điểm bán "${phone}" không hợp lệ.`,
        });
      }

      let ownerId: string | null = null;
      if (ownerEmail) {
        if (!EMAIL_RE.test(ownerEmail)) {
          rowErrors.push({
            rowNo,
            field: 'ownerEmail',
            message: `Email chủ điểm bán "${ownerEmail}" không đúng định dạng.`,
          });
        } else {
          const foundUserId = userByEmail.get(ownerEmail) ?? null;
          if (!foundUserId) {
            rowErrors.push({
              rowNo,
              field: 'ownerEmail',
              message: `Không tìm thấy tài khoản người dùng với email "${ownerEmail}".`,
            });
          } else {
            ownerId = foundUserId;
          }
        }
      }

      let isActive = true;
      if (isActiveRaw) {
        if (['true', '1', 'yes', 'active', 'hoatdong'].includes(isActiveRaw)) {
          isActive = true;
        } else if (['false', '0', 'no', 'inactive', 'ngung'].includes(isActiveRaw)) {
          isActive = false;
        } else {
          rowErrors.push({
            rowNo,
            field: 'isActive',
            message: `Giá trị isActive "${isActiveRaw}" không hợp lệ (dùng true hoặc false).`,
          });
        }
      }

      if (rowErrors.length > 0) {
        errors.push(...rowErrors);
      } else {
        seenCodes.add(code);
        valid.push({
          rowNo,
          code,
          name,
          province,
          district: district || null,
          address,
          phone: phone || null,
          ownerId,
          ownerEmail: ownerEmail || null,
          isActive,
        });
      }
    }

    const invalidRowSet = new Set(errors.map((e) => e.rowNo));
    if (input.dryRun) {
      return {
        dryRun: true,
        entity: 'stores' as const,
        totalRows: dataRows.length,
        validRows: valid.length,
        invalidRows: invalidRowSet.size,
        preview: valid.slice(0, 50).map((r) => ({
          rowNo: r.rowNo,
          key: r.code,
          name: r.name,
          province: r.province,
          district: r.district,
          address: r.address,
          ownerEmail: r.ownerEmail,
          isActive: r.isActive,
        })),
        errors,
      };
    }

    if (input.onError === 'abort' && errors.length > 0) {
      throw new BadRequestException({
        code: 'IMPORT_VALIDATION_FAILED',
        message: `Phát hiện ${errors.length} lỗi ở ${invalidRowSet.size} dòng dữ liệu; đã hủy toàn bộ đợt import (onError=abort).`,
        details: {
          totalRows: dataRows.length,
          validRows: valid.length,
          invalidRows: invalidRowSet.size,
          errors,
        },
      });
    }

    let created = 0;
    let updated = 0;

    await this.prisma.$transaction(async (tx) => {
      for (const row of valid) {
        const existing = await tx.store.findUnique({
          where: { code: row.code },
          select: { id: true },
        });
        if (existing) {
          await tx.store.update({
            where: { id: existing.id },
            data: {
              name: row.name,
              province: row.province,
              district: row.district,
              address: row.address,
              phone: row.phone,
              ...(row.ownerId ? { ownerId: row.ownerId } : {}),
              isActive: row.isActive,
              deletedAt: null,
            },
          });
          updated += 1;
        } else {
          await tx.store.create({
            data: {
              code: row.code,
              name: row.name,
              province: row.province,
              district: row.district,
              address: row.address,
              phone: row.phone,
              ownerId: row.ownerId,
              isActive: row.isActive,
            },
          });
          created += 1;
        }
      }
    });

    await this.publicCatalog.bustCache();
    const skipped = invalidRowSet.size;
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'admin.bulk_import',
      entityType: 'stores',
      after: {
        fileName: input.fileName,
        onError: input.onError,
        totalRows: dataRows.length,
        created,
        updated,
        skipped,
        errorCount: errors.length,
      },
    });

    return {
      dryRun: false,
      entity: 'stores' as const,
      totalRows: dataRows.length,
      created,
      updated,
      skipped,
      errors,
    };
  }
}
