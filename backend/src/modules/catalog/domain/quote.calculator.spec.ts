/**
 * Unit test cho công thức báo giá thuần (HC-29): không DB, không Nest, `now` cố định.
 * Mỗi ca dùng số cụ thể trong brief để người rà soát đối chiếu được bằng tay.
 */
import {
  computeDiscount,
  computeQuote,
  QuoteError,
  type QuoteInput,
  type QuoteVoucher,
} from './quote.calculator';

const now = new Date('2026-06-15T00:00:00Z');
const ID = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;

const voucher = (over: Partial<QuoteVoucher> = {}): QuoteVoucher => ({
  code: 'V',
  discountType: 'FIXED',
  value: 30_000,
  maxDiscount: null,
  minOrder: 150_000,
  startsAt: new Date('2026-01-01T00:00:00Z'),
  endsAt: new Date('2027-01-01T00:00:00Z'),
  usageLimit: null,
  usedCount: 0,
  ...over,
});

// CLEANING basePrice 180000 + add-on 20000 + 45000 -> G = 245000; F = 15000.
const cleaning = (over: Partial<QuoteInput> = {}): QuoteInput => ({
  service: { id: ID(1), domain: 'CLEANING', title: 'Vệ sinh', basePrice: 180_000 },
  requestedAddOnIds: [ID(10), ID(11)],
  foundAddOns: [
    { id: ID(10), label: 'Add-on A', price: 20_000 },
    { id: ID(11), label: 'Add-on B', price: 45_000 },
  ],
  foundUrgency: null,
  settings: { platformFee: 15_000 },
  foundVoucher: null,
  now,
  ...over,
});

const repair = (over: Partial<QuoteInput> = {}): QuoteInput => ({
  service: { id: ID(2), domain: 'REPAIR', title: 'Sửa điện', basePrice: 999_000 },
  requestedAddOnIds: [],
  foundAddOns: [],
  requestedUrgencyId: ID(20),
  foundUrgency: { id: ID(20), label: 'Khẩn cấp', fee: 140_000 },
  settings: { platformFee: 15_000 },
  foundVoucher: null,
  now,
  ...over,
});

const withCode = (v: QuoteVoucher): Partial<QuoteInput> => ({
  requestedVoucherCode: v.code,
  foundVoucher: v,
});

const codeOf = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (e) {
    return e instanceof QuoteError ? e.code : 'OTHER';
  }
  return undefined;
};

describe('computeQuote', () => {
  it('CLEANING without voucher: G 245000, D 0, T 260000', () => {
    const q = computeQuote(cleaning());
    expect(q).toMatchObject({
      serviceAmount: 245_000,
      platformFee: 15_000,
      discount: 0,
      total: 260_000,
    });
    expect(q.voucherCode).toBeNull();
    expect(q.note).toBeNull();
    expect(q.lines.map((l) => l.kind)).toEqual(['SERVICE', 'ADD_ON', 'ADD_ON', 'PLATFORM_FEE']);
    // Tổng các dòng phải bằng T (bảng kê khớp công thức).
    expect(q.lines.reduce((s, l) => s + l.amount, 0)).toBe(q.total);
  });

  it('CLEANING with FIXED 30000 (minOrder 150000): D 30000, T 230000, DISCOUNT line is negative', () => {
    const q = computeQuote(cleaning(withCode(voucher())));
    expect(q).toMatchObject({ discount: 30_000, total: 230_000, voucherCode: 'V' });
    expect(q.lines.at(-1)).toMatchObject({ kind: 'DISCOUNT', amount: -30_000 });
    expect(q.lines.reduce((s, l) => s + l.amount, 0)).toBe(q.total);
  });

  it('REPAIR: the listed price plus the urgency fee, fixed when booking', () => {
    const q = computeQuote(repair());
    expect(q).toMatchObject({
      serviceAmount: 1_139_000,
      platformFee: 15_000,
      discount: 0,
      total: 1_154_000,
    });
    expect(q.lines.map((l) => l.kind)).toEqual(['SERVICE', 'URGENCY_FEE', 'PLATFORM_FEE']);
    expect(q.note).toBe('Giá cố định, thợ không thu thêm khi tới nhà');
  });

  it('REPAIR: a normal visit has no urgency line', () => {
    const q = computeQuote(repair({ foundUrgency: { id: ID(20), label: 'Tiêu chuẩn', fee: 0 } }));
    expect(q.lines.map((l) => l.kind)).toEqual(['SERVICE', 'PLATFORM_FEE']);
    expect(q.serviceAmount).toBe(999_000);
  });

  it('APPLIANCE -> QUOTE_DOMAIN_UNSUPPORTED', () => {
    const input = cleaning({
      service: { id: ID(3), domain: 'APPLIANCE', title: 'Máy lạnh', basePrice: 1 },
    });
    expect(codeOf(() => computeQuote(input))).toBe('QUOTE_DOMAIN_UNSUPPORTED');
  });

  describe('option validation', () => {
    it('CLEANING with an unknown/inactive add-on id', () => {
      const input = cleaning({
        requestedAddOnIds: [ID(10), ID(99)],
        foundAddOns: [{ id: ID(10), label: 'A', price: 1 }],
      });
      expect(codeOf(() => computeQuote(input))).toBe('QUOTE_OPTION_INVALID');
    });
    it('CLEANING with duplicate add-on ids', () => {
      const input = cleaning({
        requestedAddOnIds: [ID(10), ID(10)],
        foundAddOns: [{ id: ID(10), label: 'A', price: 1 }],
      });
      expect(codeOf(() => computeQuote(input))).toBe('QUOTE_OPTION_INVALID');
    });
    it('CLEANING with urgencyId', () => {
      expect(codeOf(() => computeQuote(cleaning({ requestedUrgencyId: ID(20) })))).toBe(
        'QUOTE_OPTION_INVALID',
      );
    });
    it('REPAIR with add-ons', () => {
      expect(codeOf(() => computeQuote(repair({ requestedAddOnIds: [ID(10)] })))).toBe(
        'QUOTE_OPTION_INVALID',
      );
    });
    it('REPAIR without urgency, or with an unknown urgency', () => {
      expect(
        codeOf(() => computeQuote(repair({ requestedUrgencyId: undefined, foundUrgency: null }))),
      ).toBe('QUOTE_OPTION_INVALID');
      expect(codeOf(() => computeQuote(repair({ foundUrgency: null })))).toBe(
        'QUOTE_OPTION_INVALID',
      );
    });
  });

  describe('voucher rejection (never silently ignored)', () => {
    it('unknown code', () => {
      const input = cleaning({ requestedVoucherCode: 'NOPE', foundVoucher: null });
      expect(codeOf(() => computeQuote(input))).toBe('VOUCHER_INVALID');
    });
    it('G 100000 below minOrder 150000', () => {
      const input = cleaning({
        requestedAddOnIds: [],
        foundAddOns: [],
        service: { id: ID(1), domain: 'CLEANING', title: 'Vệ sinh', basePrice: 100_000 },
        ...withCode(voucher()),
      });
      expect(codeOf(() => computeQuote(input))).toBe('VOUCHER_INVALID');
    });
  });
});

describe('computeDiscount', () => {
  it('PERCENT 10 capped by maxDiscount 20000 (24500 is cut) on G 245000', () => {
    expect(
      computeDiscount(
        voucher({ discountType: 'PERCENT', value: 10, maxDiscount: 20_000 }),
        245_000,
        now,
      ),
    ).toBe(20_000);
  });
  it('PERCENT 15 without cap floors: G 199999 -> 29999', () => {
    expect(
      computeDiscount(
        voucher({ discountType: 'PERCENT', value: 15, maxDiscount: null }),
        199_999,
        now,
      ),
    ).toBe(29_999);
  });
  it('FIXED 300000 on G 245000 never exceeds G, so T equals F', () => {
    const v = voucher({ value: 300_000 });
    expect(computeDiscount(v, 245_000, now)).toBe(245_000);
    const q = computeQuote(cleaning(withCode(v)));
    expect(q.discount).toBe(245_000);
    expect(q.total).toBe(q.platformFee);
  });
  it('expired exactly at endsAt -> VOUCHER_INVALID', () => {
    expect(codeOf(() => computeDiscount(voucher({ endsAt: now }), 245_000, now))).toBe(
      'VOUCHER_INVALID',
    );
  });
  it('not started yet -> VOUCHER_INVALID', () => {
    expect(
      codeOf(() =>
        computeDiscount(voucher({ startsAt: new Date(now.getTime() + 1) }), 245_000, now),
      ),
    ).toBe('VOUCHER_INVALID');
  });
  it('used up (usedCount = usageLimit) -> VOUCHER_INVALID', () => {
    expect(
      codeOf(() => computeDiscount(voucher({ usageLimit: 5, usedCount: 5 }), 245_000, now)),
    ).toBe('VOUCHER_INVALID');
  });
  it('G below minOrder -> VOUCHER_INVALID', () => {
    expect(codeOf(() => computeDiscount(voucher({ minOrder: 150_000 }), 100_000, now))).toBe(
      'VOUCHER_INVALID',
    );
  });
});

// Spec resale §6.1, §6.4: kiểm định dùng giá gốc và không nhận tùy chọn của nhóm khác.
describe('INSPECTION quote', () => {
  const input = cleaning({
    service: { id: ID(4), domain: 'INSPECTION', title: 'Kiểm định', basePrice: 150_000 },
    requestedAddOnIds: [],
    foundAddOns: [],
  });

  it('charges G 150000, F 15000, T 165000', () => {
    expect(computeQuote(input)).toMatchObject({
      serviceAmount: 150_000,
      platformFee: 15_000,
      total: 165_000,
    });
  });

  it.each([{ requestedUrgencyId: ID(20) }, { requestedAddOnIds: [ID(10)] }])(
    'rejects unsupported option %j',
    (option) => {
      expect(codeOf(() => computeQuote({ ...input, ...option }))).toBe('QUOTE_OPTION_INVALID');
    },
  );
});
