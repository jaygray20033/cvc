import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { Injectable, Logger } from '@nestjs/common';
import PDFDocument from 'pdfkit';

// P5.4 — server-side contract PDF renderer. The PDF is intentionally unsigned:
// it only draws fixed signature boxes for each party. vContract rejects a PDF
// that already contains an invalid signature (0x00211), so this renderer never
// adds a digital signature or a scanned signature image.
//
// `page` in a slot is 1-based *inside the signature block*. The block always
// starts on a new page after the terms, which keeps fixed coordinates stable
// even when a template edit makes the body longer.

export interface ContractSignatureSlot {
  role: string;
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  label?: string;
}

export interface ContractPdfParty {
  role: string;
  displayName: string;
  documentNumber?: string | null;
  signOrder?: number;
}

export interface RenderContractPdfInput {
  contractNo: string;
  title: string;
  content: string;
  templateType: string;
  templateVersion: number;
  parties: ContractPdfParty[];
  signatureLayout?: unknown;
  signedDate?: Date;
  legalApprovalNote?: string | null;
}

const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const MARGIN = 50;
const BODY_BOTTOM = A4_HEIGHT - 70;
const FONT_DIR = join(__dirname, '..', 'assets', 'fonts');
const REGULAR_FONT = join(FONT_DIR, 'NotoSans-Regular.ttf');
const BOLD_FONT = join(FONT_DIR, 'NotoSans-Bold.ttf');

export function parseSignatureLayout(value: unknown): ContractSignatureSlot[] {
  if (!Array.isArray(value)) return [];
  const slots: ContractSignatureSlot[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const row = raw as Record<string, unknown>;
    const role = typeof row.role === 'string' ? row.role.trim().toLowerCase() : '';
    const page = Number(row.page);
    const x = Number(row.x);
    const y = Number(row.y);
    const width = Number(row.width);
    const height = Number(row.height);
    if (!role || !Number.isFinite(page) || page < 1) continue;
    if (![x, y, width, height].every((n) => Number.isFinite(n))) continue;
    if (width <= 0 || height <= 0) continue;
    slots.push({
      role,
      page: Math.floor(page),
      x: clamp(x, MARGIN, A4_WIDTH - MARGIN),
      y: clamp(y, MARGIN, A4_HEIGHT - MARGIN),
      width: clamp(width, 40, A4_WIDTH - 2 * MARGIN),
      height: clamp(height, 30, A4_HEIGHT - 2 * MARGIN),
      label: typeof row.label === 'string' ? row.label.slice(0, 120) : undefined,
    });
  }
  return slots;
}

@Injectable()
export class ContractPdfService {
  private readonly logger = new Logger(ContractPdfService.name);

  async render(input: RenderContractPdfInput): Promise<Buffer> {
    const regular = this.fontPath(REGULAR_FONT);
    const bold = this.fontPath(BOLD_FONT);
    const slots = parseSignatureLayout(input.signatureLayout);
    const parties = input.parties;
    const usedSlots =
      slots.length > 0
        ? slots.filter((slot) => parties.some((party) => party.role.toLowerCase() === slot.role))
        : autoLayout(parties);

    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN },
      bufferPages: true,
      info: {
        Title: `${input.title} - ${input.contractNo}`,
        Author: 'Công ty TNHH CVC',
        Subject: input.templateType,
        Creator: 'CVC contract renderer (P5.4)',
      },
    });
    doc.registerFont('NotoSans', regular);
    doc.registerFont('NotoSans-Bold', bold);

    return await new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      doc.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      try {
        this.renderHeader(doc, input);
        this.renderBody(doc, input.content);
        this.renderSignatureBlock(doc, input, usedSlots, parties);
        this.renderFooters(doc);
        doc.end();
      } catch (error) {
        reject(error);
      }
    });
  }

  private renderHeader(doc: PDFKit.PDFDocument, input: RenderContractPdfInput): void {
    doc.font('NotoSans-Bold').fontSize(13).fillColor('#111111');
    doc.text(input.title.toUpperCase(), { align: 'center' });
    doc.moveDown(0.25);
    doc.font('NotoSans').fontSize(9).fillColor('#444444');
    doc.text(
      `Số hợp đồng: ${input.contractNo}  ·  Mẫu ${input.templateType} v${input.templateVersion}`,
      { align: 'center' },
    );
    doc.moveDown(0.8);
    doc
      .moveTo(MARGIN, doc.y)
      .lineTo(A4_WIDTH - MARGIN, doc.y)
      .strokeColor('#bbbbbb')
      .lineWidth(0.6)
      .stroke();
    doc.moveDown(0.8);
  }

  private renderBody(doc: PDFKit.PDFDocument, content: string): void {
    const paragraphs = content.replace(/\r\n/g, '\n').split('\n');
    doc.font('NotoSans').fontSize(10).fillColor('#111111');
    for (const line of paragraphs) {
      const text = line.trim();
      if (!text) {
        doc.moveDown(0.45);
        continue;
      }
      const isHeading =
        /^(Điều\s+\d+|Article\s+\d+|CỘNG HÒA|SOCIALIST REPUBLIC|Độc lập|HỢP ĐỒNG|SOURCING FACILITATION|THỎA THUẬN|ĐẠI DIỆN|FOR AND ON BEHALF)/i.test(
          text,
        );
      if (isHeading) {
        doc.font('NotoSans-Bold').fontSize(10.5);
        doc.text(text, {
          align: /^(Điều|Article)\b/i.test(text) ? 'left' : 'center',
          lineGap: 1.5,
        });
        doc.font('NotoSans').fontSize(10);
      } else {
        doc.text(text, { align: 'justify', lineGap: 2.5, paragraphGap: 2 });
      }
      if (doc.y > BODY_BOTTOM) {
        doc.addPage();
        doc.font('NotoSans').fontSize(10).fillColor('#111111');
      }
    }
  }

  private renderSignatureBlock(
    doc: PDFKit.PDFDocument,
    input: RenderContractPdfInput,
    slots: ContractSignatureSlot[],
    parties: ContractPdfParty[],
  ): void {
    const maxPage = slots.reduce((max, slot) => Math.max(max, slot.page), 1);
    // The signature block starts on a fresh page so body pagination never moves
    // a fixed signature slot.
    doc.addPage();
    for (let page = 2; page <= maxPage; page += 1) doc.addPage();

    const startIndex = doc.bufferedPageRange();
    // bufferedPageRange().start points at the first page in the buffer. The
    // number of already buffered pages is the offset of the signature block.
    const signatureStart = startIndex.start + startIndex.count - maxPage;

    doc.switchToPage(signatureStart);
    doc.font('NotoSans-Bold').fontSize(11).fillColor('#111111');
    const titleY = 70;
    doc.text('XÁC NHẬN CỦA CÁC BÊN', MARGIN, titleY, {
      width: A4_WIDTH - 2 * MARGIN,
      align: 'center',
    });
    doc.font('NotoSans').fontSize(9).fillColor('#555555');
    doc.text(
      'Hợp đồng được lập thành bản điện tử. Các bên ký tại các vị trí dưới đây; chữ ký được thực hiện trên hệ thống hợp đồng điện tử hoặc ký tay theo thỏa thuận.',
      MARGIN,
      titleY + 22,
      { width: A4_WIDTH - 2 * MARGIN, align: 'center' },
    );

    for (const slot of slots) {
      const party = parties.find((row) => row.role.toLowerCase() === slot.role);
      if (!party) continue;
      const pageIndex = signatureStart + slot.page - 1;
      doc.switchToPage(pageIndex);

      const label = slot.label ?? `BÊN ${party.role.toUpperCase()}`;
      doc
        .save()
        .rect(slot.x, slot.y, slot.width, slot.height)
        .dash(3, { space: 3 })
        .lineWidth(0.8)
        .strokeColor('#777777')
        .stroke()
        .undash()
        .restore();

      doc.font('NotoSans-Bold').fontSize(8.5).fillColor('#333333');
      doc.text(label, slot.x + 6, slot.y + 7, { width: slot.width - 12, lineBreak: false });
      doc.font('NotoSans').fontSize(8).fillColor('#444444');
      doc.text(`Đơn vị: ${party.displayName}`, slot.x + 6, slot.y + 24, {
        width: slot.width - 12,
        height: 26,
      });
      if (party.documentNumber) {
        doc.text(`MST/CCCD: ${party.documentNumber}`, slot.x + 6, slot.y + 46, {
          width: slot.width - 12,
          lineBreak: false,
        });
      }
      doc.fontSize(7.5).fillColor('#777777');
      doc.text('Ký, ghi rõ họ tên', slot.x + 6, slot.y + slot.height - 20, {
        width: slot.width - 12,
        lineBreak: false,
      });
    }

    // Keep the legal-approval warning visible in draft/UAT renders without
    // pretending the content is approved.
    if (!input.legalApprovalNote) return;
    doc.switchToPage(signatureStart);
    doc.font('NotoSans').fontSize(7.5).fillColor('#777777');
    doc.text(input.legalApprovalNote, MARGIN, A4_HEIGHT - 60, {
      width: A4_WIDTH - 2 * MARGIN,
      align: 'center',
    });
  }

  private renderFooters(doc: PDFKit.PDFDocument): void {
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i += 1) {
      doc.switchToPage(i);
      const previous = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc.font('NotoSans').fontSize(7.5).fillColor('#888888');
      doc.text(`Trang ${i + 1}/${range.count}`, MARGIN, A4_HEIGHT - 38, {
        width: A4_WIDTH - 2 * MARGIN,
        align: 'center',
        lineBreak: false,
      });
      doc.page.margins.bottom = previous;
    }
  }

  private fontPath(candidate: string): string {
    if (existsSync(candidate)) return candidate;
    // ts-jest runs from src, the Nest build copies assets next to dist. Try a
    // couple of known layouts so tests and production behave the same.
    const fallbacks = [
      join(process.cwd(), 'src', 'assets', 'fonts', candidate.split(/[\\/]/).pop() ?? ''),
      join(process.cwd(), 'dist', 'assets', 'fonts', candidate.split(/[\\/]/).pop() ?? ''),
      join(process.cwd(), 'assets', 'fonts', candidate.split(/[\\/]/).pop() ?? ''),
    ];
    for (const fallback of fallbacks) {
      if (existsSync(fallback)) return fallback;
    }
    this.logger.error({ candidate }, 'contract PDF font not found');
    throw new Error(
      'Không tìm thấy font tiếng Việt để render PDF hợp đồng (src/assets/fonts/NotoSans-Regular.ttf).',
    );
  }
}

function autoLayout(parties: ContractPdfParty[]): ContractSignatureSlot[] {
  const ordered = [...parties].sort((a, b) => (a.signOrder ?? 1) - (b.signOrder ?? 1));
  return ordered.map((party, index) => ({
    role: party.role.toLowerCase(),
    page: Math.floor(index / 2) + 1,
    x: index % 2 === 0 ? 55 : 320,
    y: 90 + Math.floor(index / 4) * 190,
    width: 220,
    height: 110,
    label: `BÊN ${party.role.toUpperCase()}`,
  }));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
