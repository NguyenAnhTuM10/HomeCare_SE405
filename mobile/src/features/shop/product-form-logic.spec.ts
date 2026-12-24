import { checkProduct, emptyDraft, variantError, type ProductDraft } from './product-form-logic';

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
