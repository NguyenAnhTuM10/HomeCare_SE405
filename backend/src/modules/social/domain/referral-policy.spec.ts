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
  buyerId: 'buyer',
  referrerId: 'creator',
  followers: CREATOR_MIN_FOLLOWERS + 1,
  referrerLocked: false,
};

describe('commission rate of a click', () => {
  it('uses the shop rate for new goods and a fixed 1% for used goods', () => {
    expect(commissionRate(click)).toBe(8);
    expect(commissionRate({ ...click, card: card('LISTING') })).toBe(1);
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
