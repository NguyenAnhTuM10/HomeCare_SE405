/** Layer unit: thứ tự ổn định và chuẩn hóa cùng model giữa hai nguồn. */
import { MARKET_SORTS } from '@homecare/shared';
import { modelKey } from './model-key';
import { boundary, compareEntries, type MarketKey } from './market-page';

describe('market key', () => {
  it('bỏ dấu, chữ hoa và ký tự phân cách, giữ riêng hãng và model', () => {
    expect(modelKey('Hãng Đỏ', ' M._3 ')).toBe(modelKey('hang do', 'M3'));
    expect(modelKey('AB', 'C')).not.toBe(modelKey('A', 'BC'));
    expect(modelKey('Hãng Đỏ', '-')).toBeNull();
  });

  it.each(MARKET_SORTS)('phân định điểm trùng với %s', (sort) => {
    const last: MarketKey = { value: 10, ref: { kind: 'LISTING', id: 'b' } };
    const same: MarketKey = { value: 10, ref: { kind: 'LISTING', id: 'a' } };
    const other: MarketKey = { value: 10, ref: { kind: 'PRODUCT', id: 'c' } };
    expect([other, same, last].sort((a, b) => compareEntries(sort, a, b))).toEqual([
      last,
      same,
      other,
    ]);
    expect(boundary(sort, 'LISTING', last)).toMatchObject({ includeTie: true, tieId: 'b' });
    expect(boundary(sort, 'PRODUCT', last)).toMatchObject({ includeTie: true, tieId: undefined });
    expect(boundary(sort, 'LISTING', other)).toMatchObject({ includeTie: false });
  });
});
