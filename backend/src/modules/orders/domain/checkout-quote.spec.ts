/** Hai ví dụ tiền trong docs/specs/market.md mục 6 và các ca biên của hoa hồng. */
import { commissionOf, quoteGroups, sellerNetOf, type QuotedLine } from './checkout-quote';

const line = (extra: Partial<QuotedLine> = {}): QuotedLine => ({
  ref: { kind: 'PRODUCT', id: 'robot' },
  variantId: 'variant',
  qty: 1,
  title: 'Robot hút bụi',
  variantLabel: null,
  category: 'SMALL_ELECTRIC',
  photoPath: null,
  photoKey: null,
  unitPrice: 2_490_000,
  sellerId: 'shop',
  seller: { name: 'Nhà Sạch', shopId: 'shop-id', publicId: null },
  district: 'Quận 1',
  ...extra,
});
const washer = line({
  ref: { kind: 'LISTING', id: 'washer' },
  variantId: null,
  category: 'WASHER',
  unitPrice: 3_500_000,
  sellerId: 'neighbour',
});
const click = (of: QuotedLine, ratePercent: number, referrerId = 'creator') => ({
  ref: of.ref,
  clickId: 'click',
  referrerId,
  ratePercent,
});
const settle = (item: QuotedLine, ratePercent: number) => {
  const [group] = quoteGroups([item], 'Quận 1');
  const reward = commissionOf(item, 'buyer', [click(item, ratePercent)])!;
  return { ...group.view, fee: group.platformFee, reward, net: sellerNetOf(group, [reward]) };
};

describe('checkout quote', () => {
  it('đồ mới: shop trả hoa hồng từ tiền bán', () => {
    expect(settle(line(), 8)).toMatchObject({
      total: 2_540_000,
      shipping: 50_000,
      protection: 0,
      fee: 74_700,
      reward: { amount: 199_200, ratePercent: 8 },
      net: 2_216_100,
    });
  });

  it('đồ cũ: hoa hồng 1% trích từ phí sàn, người bán không bị trừ thêm', () => {
    expect(settle(washer, 15)).toMatchObject({
      total: 3_690_000,
      shipping: 120_000,
      protection: 70_000,
      fee: 105_000,
      reward: { amount: 35_000, ratePercent: 1 },
      net: 3_395_000,
    });
  });

  it('tách đơn con theo người bán và loại hàng', () => {
    const groups = quoteGroups(
      [line(), washer, line({ variantId: 'other' }), line({ sellerId: 'shop-2' })],
      'Quận 1',
    );
    expect(groups.map(({ sellerId, lines }) => [sellerId, lines.length])).toEqual([
      ['shop', 2],
      ['neighbour', 1],
      ['shop-2', 1],
    ]);
  });

  it('làm tròn xuống theo từng dòng sau khi nhân số lượng', () => {
    const item = line({ unitPrice: 1_099, qty: 3 });
    expect(commissionOf(item, 'buyer', [click(item, 10)])?.amount).toBe(329);
  });

  it.each([
    ['không có lượt bấm', []],
    ['tự giới thiệu cho mình', [click(line(), 8, 'buyer')]],
    ['người bán tự giới thiệu', [click(line(), 8, 'shop')]],
    ['lượt bấm vào món khác', [click(washer, 8)]],
    ['shop không trả hoa hồng', [click(line(), 0)]],
    ['tỷ lệ vượt trần', [click(line(), 21)]],
  ])('không tính hoa hồng khi %s', (_reason, clicks) => {
    expect(commissionOf(line(), 'buyer', clicks)).toBeUndefined();
  });
});
