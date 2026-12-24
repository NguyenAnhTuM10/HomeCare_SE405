import {
  commissionAmount,
  emptyFilters,
  marketSearch,
  priceRangeError,
  priceText,
} from './market-logic';

describe('market logic', () => {
  it('builds the query from filled filters only', () => {
    expect(marketSearch(emptyFilters)).toBe('?condition=ALL&sort=NEWEST');
    expect(
      marketSearch(
        { ...emptyFilters, condition: 'USED', category: 'WASHER', q: ' máy ', minPrice: '1000' },
        'abc',
      ),
    ).toBe('?condition=USED&category=WASHER&q=m%C3%A1y&minPrice=1000&sort=NEWEST&cursor=abc');
  });

  it('rejects a reversed or non numeric price range', () => {
    expect(priceRangeError('200', '100')).not.toBe('');
    expect(priceRangeError('1e3', '')).not.toBe('');
    expect(priceRangeError('100', '200')).toBe('');
  });

  it('floors the commission and prefixes a price range', () => {
    expect(commissionAmount(2_490_000, 8)).toBe(199_200);
    expect(commissionAmount(1_999, 1)).toBe(19);
    expect(priceText(1000, 2000)).toBe('Từ 1.000đ');
    expect(priceText(null)).toBe('');
  });
});
