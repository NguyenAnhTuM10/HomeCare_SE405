/**
 * Test unit của layer domain: kiểm biên trả giá và điều kiện trả lời theo spec §6.9.
 * Các ca dùng dữ liệu thuần, không cần giao dịch hay DB.
 */
import {
  assertAnswerable,
  assertOfferAmount,
  assertOfferQuota,
  OFFER_WINDOW_MS,
} from './offer.policy';

describe('offer policy (§6.9)', () => {
  it.each([
    [500_001, 1_000_001],
    [1_000_000, 1_000_001],
    [100_000, 150_000],
  ])('allows amount %i against listing price %i', (amount, askingPrice) => {
    expect(() => assertOfferAmount(amount, askingPrice)).not.toThrow();
  });

  it.each([
    [490_000, 1_000_000],
    [500_000, 1_000_001],
    [1_000_000, 1_000_000],
    [1_000_001, 1_000_000],
    [99_999, 150_000],
    [500_000.5, 1_000_000],
  ])('rejects amount %s against listing price %s', (amount, askingPrice) => {
    expect(() => assertOfferAmount(amount, askingPrice)).toThrow(
      expect.objectContaining({ code: 'RESALE_OFFER_TOO_LOW' }),
    );
  });

  it('permits the third offer in a rolling 24-hour window and rejects the fourth', () => {
    expect(OFFER_WINDOW_MS).toBe(86_400_000);
    expect(() => assertOfferQuota(2)).not.toThrow();
    expect(() => assertOfferQuota(3)).toThrow(
      expect.objectContaining({ code: 'RESALE_OFFER_LIMIT' }),
    );
  });

  const pending = { status: 'PENDING', listingPrice: 1_000_000 } as const;
  const listing = { visible: true, askingPrice: 1_000_000 };

  it('allows a reply when the offer is pending and the visible listing price is unchanged', () => {
    expect(() => assertAnswerable(pending, listing)).not.toThrow();
  });

  it.each(['ACCEPTED', 'DECLINED', 'CLOSED'] as const)(
    'rejects replies to a %s offer',
    (status) => {
      expect(() => assertAnswerable({ ...pending, status }, listing)).toThrow(
        expect.objectContaining({ code: 'RESALE_OFFER_INVALID' }),
      );
    },
  );

  it.each([
    { visible: false, askingPrice: 1_000_000 },
    { visible: true, askingPrice: 1_100_000 },
    { visible: true, askingPrice: null },
  ])('rejects replies after listing visibility or price changes: %j', (current) => {
    expect(() => assertAnswerable(pending, current)).toThrow(
      expect.objectContaining({ code: 'RESALE_OFFER_INVALID' }),
    );
  });
});
