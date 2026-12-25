/** Luật phân loại và tồn kho của gian hàng. */
import {
  assertNewLabel,
  assertPositiveQuantities,
  inLockOrder,
  priceBounds,
} from './product-policy';

const rejected = expect.objectContaining({ code: 'VALIDATION_FAILED' });

describe('product policy', () => {
  it('khoảng giá lấy từ mọi phân loại', () => {
    expect(priceBounds([{ price: 300 }, { price: 100 }, { price: 200 }])).toEqual({
      priceMin: 100,
      priceMax: 300,
    });
  });

  it('tên phân loại không trùng, không phân biệt hoa thường', () => {
    const variants = [{ label: 'Trắng' }];
    expect(() => assertNewLabel(variants, 'TRẮNG')).toThrow(rejected);
    expect(() => assertNewLabel(variants, 'Đen')).not.toThrow();
  });

  it.each([0, -1, 1.5, Number.NaN])('từ chối số lượng %s', (qty) => {
    expect(() => assertPositiveQuantities([{ qty: 1 }, { qty }])).toThrow(rejected);
  });

  it('khóa theo id tăng dần mà không đổi thứ tự của giỏ', () => {
    const lines = [{ variantId: 'b' }, { variantId: 'a' }];
    expect(inLockOrder(lines).map(({ variantId }) => variantId)).toEqual(['a', 'b']);
    expect(lines[0].variantId).toBe('b');
  });
});
