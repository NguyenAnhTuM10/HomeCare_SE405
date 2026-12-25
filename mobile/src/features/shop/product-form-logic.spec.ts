import {
  checkProduct,
  emptyDraft,
  variantError,
  type ProductDraft,
  cutNotice,
  sellerShare,
} from './product-form-logic';

const draft: ProductDraft = {
  ...emptyDraft,
  title: 'Nồi cơm điện 1.8L',
  category: 'KITCHEN',
  brand: 'Sharp',
  description: 'Nồi cơm mới, bảo hành 12 tháng',
  variants: [{ label: 'Trắng', price: '500000', stock: '3' }],
};

describe('product form', () => {
  it('accepts a complete product', () => {
    expect(checkProduct(draft, 1, false).errors).toEqual({});
  });

  it('points at the wrong fields', () => {
    expect(Object.keys(checkProduct(emptyDraft, 0, false).errors).sort()).toEqual([
      'brand',
      'category',
      'description',
      'photos',
      'title',
      'variants',
    ]);
    expect(variantError({ label: 'A', price: '10', stock: '1' })).toContain('Giá');
    expect(
      checkProduct(
        { ...draft, variants: [draft.variants[0]!, { ...draft.variants[0]!, label: 'trắng' }] },
        1,
        false,
      ).errors.variants,
    ).toBe('Tên phân loại bị trùng');
  });

  it('does not check variants while editing', () => {
    expect(checkProduct({ ...draft, variants: [] }, 2, true).errors).toEqual({});
  });
});

describe('hoa hồng trên form', () => {
  it('chia tiền đúng ví dụ của spec, tổng luôn bằng giá bán', () => {
    expect(sellerShare(2_490_000, 8)).toEqual({ fee: 74_700, reward: 199_200, left: 2_216_100 });
    const { fee, reward, left } = sellerShare(1_099, 10);
    expect(fee + reward + left).toBe(1_099);
  });

  it('chỉ nhắc khi hạ mức đã lưu', () => {
    expect(cutNotice(15, 2)).toContain('15% thêm 30 ngày');
    expect(cutNotice(8, 10)).toBeNull();
    expect(cutNotice(undefined, 0)).toBeNull();
  });
});
