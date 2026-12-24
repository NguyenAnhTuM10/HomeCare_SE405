/** Ai được tính hoa hồng cho một lượt bấm, và với tỷ lệ nào. */
import { CREATOR_MIN_FOLLOWERS, type MarketItemCard } from '@homecare/shared';
import { commissionRate } from './referral-policy';

const card = (kind: 'PRODUCT' | 'LISTING', extra: Partial<MarketItemCard> = {}) =>
  ({
    ref: { kind, id: 'item' },
    availability: 'AVAILABLE',
    commissionPercent: 8,
    ...extra,
  }) as MarketItemCard;
const click = {
  card: card('PRODUCT'),
  ownerId: 'shop',
  commissionCuts: [],
  promotedSince: new Date('2026-12-01T00:00:00Z'),
  now: new Date('2026-12-20T00:00:00Z'),
  buyerId: 'buyer',
  referrerId: 'creator',
  followers: CREATOR_MIN_FOLLOWERS + 1,
  referrerLocked: false,
};

describe('commission rate of a click', () => {
  it('uses the shop rate for new goods and a fixed 1% for used goods', () => {
    expect(commissionRate(click)).toBe(8);
    const used = card('LISTING', { commissionPercent: 1 });
    expect(commissionRate({ ...click, card: used })).toBe(1);
  });

  it('keeps the old rate for content older than the cut, even after a cut to zero', () => {
    const commissionCuts = [{ oldPercent: 15, cutAt: new Date('2026-12-10T00:00:00Z') }];
    const off = { ...click, card: card('PRODUCT', { commissionPercent: 0 }), commissionCuts };
    expect(commissionRate(off)).toBe(15);
    const newer = { ...off, promotedSince: new Date('2026-12-11T00:00:00Z') };
    expect(commissionRate(newer)).toBeNull();
  });

  it.each([
    ['the referrer has too few followers', { followers: CREATOR_MIN_FOLLOWERS }],
    ['the referrer account is locked', { referrerLocked: true }],
    ['buyers refer themselves', { referrerId: 'buyer' }],
    ['sellers refer their own item', { referrerId: 'shop' }],
    ['sellers click on their own item', { ownerId: 'buyer' }],
    ['the item is gone', { card: card('PRODUCT', { availability: 'UNAVAILABLE' }) }],
    ['the shop pays no commission', { card: card('PRODUCT', { commissionPercent: 0 }) }],
  ])('pays nothing when %s', (_reason, change) => {
    expect(commissionRate({ ...click, ...change })).toBeNull();
  });
});
