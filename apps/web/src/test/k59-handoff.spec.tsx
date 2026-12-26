import { emptyCnProduct } from '@cvc/shared';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { cnDifferences, evaluatePricing } from '@/features/staff/cn-pricing';
import type { OptionDraftState } from '@/features/staff/cn-sourcing-api';
import { CnHandoff } from '@/features/staff/pages/CnHandoff';
import { setActiveLocale } from '@/lib/i18n';

const input = {
  quantityRaw: '10000',
  unit: 'pcs',
  moqRaw: '100',
  tieredPrices: [],
  taxIncluded: false,
  unitPriceCny: '4,80',
  validUntil: '2099-12-31',
};
function entry(uid: string, unitPriceCny: string, spec: string) {
  const opt: OptionDraftState = {
    ...input,
    uid,
    unitPriceCny,
    model: uid,
    mode: 'NEW',
    companyFiles: [{ group: 'license', id: 'private-license-id', name: 'factory.pdf' }],
    quoteFileNames: ['quote.xlsx'],
    product: {
      ...emptyCnProduct(),
      values: [spec],
      files: [{ id: 'secret', name: 'lamp.jpg', group: 'photo' }],
    },
    sourceChannel: '1688',
    sourceNotes: { '1688': 'shop 1' },
    manualReview: { checked: [], strengths: 'Có mẫu', limitations: 'Ít màu' },
    leadTimeDaysRaw: '15',
    incoterms: 'FOB',
    deliveryPlace: '上海',
    legalNameZh: uid,
    legalNameEn: '',
    companyType: 'MANUFACTURER',
    companyAddress: '',
    mainProducts: 'LED',
    productName: 'LED',
    unifiedSocialCreditCode: '',
    province: '',
    city: '',
    industrialCluster: '',
    establishedYear: '',
    factoryScale: '',
    certificationsSummary: '',
    source1688Url: '',
    websiteUrl: '',
    contactName: '',
    contactPhone: '',
    contactWechat: '',
    businessLicenseFileId: null,
    businessLicenseName: '',
    businessCardFileId: null,
    businessCardName: '',
    legalVerificationConfirmed: false,
    warrantyTerms: '12 tháng',
    specMatchStatus: spec === '3500 K' ? 'EXACT_MATCH' : 'MINOR_DIFF',
    specDiffNotes: spec === '3500 K' ? '' : 'Khác màu',
    quoteAttachmentFileIds: ['quote-private'],
    fulfillment: {
      sample: { available: true },
      packaging: { available: true },
      documents: { available: true },
    },
    preliminaryPayment: {
      mode: 'DEPOSIT',
      depositPercent: '35',
      balanceTiming: 'AFTER_INSPECTION',
    },
  };
  return {
    opt,
    name: uid,
    pricing: evaluatePricing(opt),
    progress: {
      uid,
      percent: 50,
      ready: false,
      missing: { A: [], B: [], C: [], D: ['cn-check-price'] },
    },
  };
}
const props = {
  entries: [entry('A1', '4.80', '3500 K'), entry('B2', '4.50', '4000 K')],
  rows: [{ key: 'light', labelVi: 'Nhiệt độ màu', valueVi: '3500 K' }],
  notes: 'Bàn giao nội bộ',
  request: 'RFQ-59',
  blocked: false,
  edit: vi.fn(),
  close: vi.fn(),
};
describe('K5.9', () => {
  it('keeps exact CNY differences and refuses incompatible comparisons', () => {
    const base = evaluatePricing({
      ...input,
      unitPriceCny: '99999999999999.9999',
      quantityRaw: '100000000',
    });
    const lower = evaluatePricing({
      ...input,
      unitPriceCny: '99999999999999.9998',
      quantityRaw: '100000000',
    });
    expect(cnDifferences(lower, base)).toEqual({ unit: '-0.0001', total: '-10000' });
    expect(cnDifferences(evaluatePricing({ ...input, unit: 'kg' }), base)).toEqual({
      unit: null,
      total: null,
    });
    expect(cnDifferences(evaluatePricing(input), base).total).toBeNull();
    expect(cnDifferences(evaluatePricing({ ...input, unitPriceCny: '' }), base)).toEqual({
      unit: null,
      total: null,
    });
  });
  it('compares without reordering or selecting a winner and returns the exact supplier and field', () => {
    setActiveLocale('vi');
    render(<CnHandoff {...props} channels={['1688']} preview={false} />);
    const table = within(screen.getByRole('table'));
    expect(table.getByText('-0,3 CNY')).toBeVisible();
    expect(table.getByText('-3.000 CNY')).toBeVisible();
    expect(table.getByText('48.000 CNY')).toBeVisible();
    expect(table.getByText('45.000 CNY')).toBeVisible();
    expect(table.getAllByText('Có mẫu')).toHaveLength(2);
    expect(table.getAllByText('Ít màu')).toHaveLength(2);
    expect(table.getByText('Khác yêu cầu')).toBeVisible();
    expect(screen.getByRole('combobox')).toHaveValue('A1');
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'B2' } });
    expect(table.getByText('+3.000 CNY')).toBeVisible();
    expect(table.getAllByRole('columnheader')[1]).toHaveTextContent('#1');
    expect(props.edit).not.toHaveBeenCalled();
    fireEvent.click(table.getByRole('button', { name: /4000 K/ }));
    expect(props.edit).toHaveBeenCalledWith('B2', 'actual-0');
    fireEvent.click(table.getAllByText('Ít màu')[0]);
    expect(props.edit).toHaveBeenCalledWith('A1', 'review-limitations');
  });
  it('prints the same internal preview with the searched channels, notes and file names only', () => {
    setActiveLocale('vi');
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    try {
      const { container } = render(<CnHandoff {...props} channels={['1688']} preview />);
      const paper = container.querySelector('.cn-handoff-paper');
      expect(screen.getAllByRole('article')).toHaveLength(2);
      for (const value of [
        'RFQ-59',
        'Bàn giao nội bộ',
        '1688.com',
        'A1',
        'B2',
        'shop 1',
        'factory.pdf',
        'lamp.jpg',
        'quote.xlsx',
      ])
        expect(paper).toHaveTextContent(value);
      expect(paper).not.toHaveTextContent(/private-license-id|secret|quote-private/);
      expect(paper).toHaveTextContent('65%');
      expect(paper).toHaveTextContent('12 tháng');
      expect(screen.queryByRole('link')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'In bản nội bộ' }));
      expect(print).toHaveBeenCalledOnce();
    } finally {
      print.mockRestore();
    }
  });
});
