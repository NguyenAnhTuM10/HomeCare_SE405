/** Sản phẩm của shop và tin đồ cũ không được lẫn cột với nhau. */
import { itemColumns, refOf } from './item-ref';

describe('item reference columns', () => {
  it('keeps product and listing references distinct', () => {
    const ref = { kind: 'LISTING', id: 'item' } as const;
    expect(itemColumns(ref)).toEqual({ listingId: 'item', productId: null });
    expect(refOf(itemColumns(ref))).toEqual(ref);
  });

  it('means "no item" when both columns are empty', () => {
    expect(refOf(itemColumns())).toBeUndefined();
  });
});
