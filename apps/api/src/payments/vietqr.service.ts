import { buildVietQrPayload, formatVietQrAmount, resolveBankBin } from '@cvc/shared';
import { Injectable } from '@nestjs/common';
import type { PaymentStatus, Prisma, ReceivingAccount } from '@prisma/client';

import { QrEcc, renderQrPng, renderQrSvg, renderQrSvgDataUrl } from './qr-code';
import { ReceivingAccountsService } from './receiving-accounts.service';

// P5.10 — Server-side VietQR (EMVCo QRCPS-MPM / NAPAS 247) builder & renderer.
// Generates payloads, SVG, and PNG completely on CVC's server (zero paid APIs).

export interface VietQrView {
  standard: 'VietQR/NAPAS-247';
  payload: string;
  bankBin: string;
  bankName: string;
  accountNo: string;
  holderName: string;
  amount: string;
  currency: 'VND';
  content: string;
  svg: string;
  svgDataUrl: string;
}

export interface VietQrPaymentLike {
  status: PaymentStatus;
  currency: string;
  amount: Prisma.Decimal | string | number;
  requestedAmount?: Prisma.Decimal | string | number | null;
  referenceCode: string | null;
  dueAt?: Date | null;
  receivingAccount: Pick<
    ReceivingAccount,
    'bankName' | 'bankCode' | 'bankBin' | 'holderName' | 'accountNoEnc' | 'accountNoLast4'
  >;
}

export interface VietQrResult {
  qr: VietQrView | null;
  unavailableReason: string | null;
}

const PAYABLE_QR_STATUSES: PaymentStatus[] = [
  'PENDING',
  'AWAITING_PROOF',
  'PROOF_SUBMITTED',
  'REJECTED',
];

@Injectable()
export class VietQrService {
  constructor(private readonly receivingAccounts: ReceivingAccountsService) {}

  buildForPayment(payment: VietQrPaymentLike, now = new Date()): VietQrResult {
    if (payment.status === 'EXPIRED') {
      return { qr: null, unavailableReason: 'Yêu cầu thanh toán đã hết hạn.' };
    }
    if (
      payment.status === 'AWAITING_PROOF' &&
      payment.dueAt &&
      payment.dueAt.getTime() < now.getTime()
    ) {
      return { qr: null, unavailableReason: 'Yêu cầu thanh toán đã quá hạn nộp minh chứng.' };
    }
    if (!PAYABLE_QR_STATUSES.includes(payment.status)) {
      return {
        qr: null,
        unavailableReason: 'Yêu cầu thanh toán không còn ở trạng thái cần chuyển tiền.',
      };
    }
    if (payment.currency.toUpperCase() !== 'VND') {
      return { qr: null, unavailableReason: 'VietQR chỉ hỗ trợ chuyển khoản nội địa VND.' };
    }
    if (!payment.referenceCode) {
      return { qr: null, unavailableReason: 'Thiếu mã tham chiếu chuyển khoản.' };
    }

    const bankBin =
      payment.receivingAccount.bankBin ??
      resolveBankBin({
        bankCode: payment.receivingAccount.bankCode,
        bankName: payment.receivingAccount.bankName,
      });
    if (!bankBin) {
      return {
        qr: null,
        unavailableReason: 'Tài khoản nhận tiền chưa có mã BIN ngân hàng NAPAS để tạo VietQR.',
      };
    }

    const accountNo = this.receivingAccounts.decryptAccountNoSafe(
      payment.receivingAccount.accountNoEnc,
    );
    if (!accountNo) {
      return {
        qr: null,
        unavailableReason: 'Không giải mã được số tài khoản nhận tiền để tạo VietQR.',
      };
    }

    const rawAmount = (payment.requestedAmount ?? payment.amount).toString();
    let amount: string;
    try {
      amount = formatVietQrAmount(rawAmount);
    } catch {
      return { qr: null, unavailableReason: 'Số tiền không hợp lệ để tạo mã VietQR.' };
    }

    const payload = buildVietQrPayload({
      bankBin,
      accountNo,
      amount,
      content: payment.referenceCode,
      dynamic: true,
    });
    const svg = renderQrSvg(payload, { ecc: QrEcc.MEDIUM, border: 4 });
    const svgDataUrl = renderQrSvgDataUrl(svg);

    return {
      qr: {
        standard: 'VietQR/NAPAS-247',
        payload,
        bankBin,
        bankName: payment.receivingAccount.bankName,
        accountNo,
        holderName: payment.receivingAccount.holderName,
        amount,
        currency: 'VND',
        content: payment.referenceCode,
        svg,
        svgDataUrl,
      },
      unavailableReason: null,
    };
  }

  async renderPngForPayload(payload: string, sizePx = 512): Promise<Buffer> {
    return renderQrPng(payload, { ecc: QrEcc.MEDIUM, border: 4, sizePx });
  }
}
