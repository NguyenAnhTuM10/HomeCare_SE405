import type { MarketItemCard, SellerOrderView } from '@homecare/shared';

import {
  canReturn,
  lineProblem,
  mapStops,
  returnCostLine,
  toCartLine,
  type CartEntry,
} from './order-logic';

const card = { availability: 'AVAILABLE', isMine: false } as MarketItemCard;
const entry = (over: Partial<CartEntry>): CartEntry => ({
  id: 'c1',
  ref: { kind: 'PRODUCT', id: 'p1' },
  variantId: 'v1',
  variantLabel: 'Trắng',
  qty: 2,
  seenPrice: 100_000,
  card,
  price: 100_000,
  stock: 5,
  version: 3,
  ...over,
});

describe('cart line problems', () => {
  it('names what changed for each line', () => {
    expect(lineProblem(entry({}))).toBeNull();
    expect(lineProblem(entry({ price: 120_000 }))?.kind).toBe('price');
    expect(lineProblem(entry({ stock: 1 }))).toMatchObject({ kind: 'stock', max: 1 });
    expect(lineProblem(entry({ stock: 0 }))?.message).toBe('Hết hàng rồi');
    expect(lineProblem(entry({ card: { ...card, availability: 'HELD' } }))?.kind).toBe('gone');
    expect(lineProblem(entry({ card: { ...card, isMine: true } }))?.kind).toBe('gone');
  });

  it('sends the variant version only for variants', () => {
    expect(toCartLine(entry({}), 100_000).version).toBe(3);
    expect(toCartLine(entry({ variantId: null, qty: 1 }), 100_000)).not.toHaveProperty('version');
  });
});

describe('phí trả hàng báo cho người bán', () => {
  const line = (reason: string, status: string) =>
    returnCostLine({ shipping: 50_000, returnRequest: { reason, status } } as SellerOrderView);

  it('lỗi người bán: báo trước số tiền, trừ rồi thì nói đã trừ', () => {
    for (const status of ['OPEN', 'REVIEWING', 'RETURNING'])
      expect(line('DEFECT', status)).toMatch(/^Nếu nhận lại hàng, bạn chịu 100\.000đ/);
    for (const status of ['REFUNDING', 'REFUNDED'])
      expect(line('WRONG_ITEM', status)).toMatch(/^Đã trừ 100\.000đ/);
  });

  it('lý do khác không mất phí, bị bác hoặc không có yêu cầu thì không nói gì', () => {
    for (const reason of ['CHANGE_OF_MIND', 'DAMAGED_IN_TRANSIT'])
      expect(line(reason, 'OPEN')).toMatch(/không phải chịu phí/);
    expect(line('DEFECT', 'REJECTED')).toBeNull();
    expect(returnCostLine({ shipping: 50_000, returnRequest: null })).toBeNull();
  });
});

describe('order progress', () => {
  it('marks passed and current stops', () => {
    expect(mapStops('PENDING_PAYMENT', [])).toEqual(['now', 'todo', 'todo', 'todo']);
    expect(mapStops('SHIPPING', ['PICKED_UP', 'IN_TRANSIT'])).toEqual([
      'done',
      'done',
      'now',
      'todo',
    ]);
    expect(mapStops('COMPLETED', [])).toEqual(['done', 'done', 'done', 'done']);
  });

  it('closes the return button after the window', () => {
    const order = {
      status: 'DELIVERED' as const,
      reportUntil: '2026-12-24T00:00:00.000Z',
      returnRequest: null,
    };
    expect(canReturn(order, Date.parse('2026-12-23T00:00:00Z'))).toBe(true);
    expect(canReturn(order, Date.parse('2026-12-25T00:00:00Z'))).toBe(false);
  });
});
