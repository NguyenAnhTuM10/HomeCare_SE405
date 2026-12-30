import {
  commissionAmount,
  emptyFilters,
  marketSearch,
  priceRangeError,
  priceText,
  reasonText,
} from './market-logic';

describe('market logic', () => {
  it('builds the query from filled filters only', () => {
    expect(marketSearch(emptyFilters)).toBe('/for-you?condition=ALL');
    expect(marketSearch({ ...emptyFilters, sort: 'PRICE_ASC' })).toBe(
      '/items?condition=ALL&sort=PRICE_ASC',
    );
    expect(
      marketSearch(
        { ...emptyFilters, condition: 'USED', category: 'WASHER', q: ' máy ', minPrice: '1000' },
        'abc',
      ),
    ).toBe('/items?condition=USED&category=WASHER&q=m%C3%A1y&minPrice=1000&sort=NEWEST&cursor=abc');
  });

  it('explains why an item is suggested', () => {
    expect(reasonText('INTEREST', 'KITCHEN')).toBe('Vì bạn quan tâm đồ bếp');
    expect(reasonText('SIMILAR', 'KITCHEN', 'Nồi gang')).toBe('Giống Nồi gang');
    expect(reasonText('NEARBY', 'KITCHEN')).toBe('Ở gần bạn');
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
