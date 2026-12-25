/** Luật thuần của form đăng đồ cũ: lỗi từng ô, bước có lỗi, đổi bảo hành, chỉ gửi trường đổi. */
import type { ResaleListing } from '@homecare/shared';
import {
  emptyValues,
  firstErrorStep,
  formErrors,
  toFields,
  initialWarranty,
  listingChange,
  todayInVietnam,
  warrantyDate,
  type FormValues,
} from './form-logic';

const today = '2026-12-24';
const valid: FormValues = {
  ...emptyValues,
  category: 'WASHER',
  brand: 'LG',
  model: 'WM-1',
};

describe('formErrors', () => {
  it('form đủ thông tin thì không lỗi', () => {
    expect(formErrors(valid, 1, today)).toEqual({});
    expect(firstErrorStep({})).toBeNull();
  });

  it('trống thì báo đúng ô và đưa về bước ảnh trước', () => {
    const errors = formErrors(emptyValues, 0, today);
    expect(errors.photos).toBe('Cần ít nhất 1 ảnh');
    expect(Object.keys(errors).sort()).toEqual(['brand', 'category', 'model', 'photos']);
    expect(firstErrorStep(errors)).toBe(0);
  });

  it('thiếu model thì về bước thông tin', () => {
    const errors = formErrors({ ...valid, model: '  ' }, 1, today);
    expect(Object.keys(errors)).toEqual(['model']);
    expect(firstErrorStep(errors)).toBe(1);
  });

  it.each(['20', '1899', '2101', 'abcd'])('năm mua %s bị từ chối', (year) => {
    expect(formErrors({ ...valid, year }, 1, today).year).toBeDefined();
  });

  it('còn bảo hành mà chưa chọn đủ, hoặc chọn tháng đã qua, thì báo lỗi', () => {
    const pick = (month: number | undefined, year: number) =>
      formErrors({ ...valid, warrantyChoice: { has: true, month, year } }, 1, today).warranty;
    expect(pick(undefined, 2027)).toBeDefined();
    expect(pick(11, 2026)).toBeDefined();
    expect(pick(12, 2026)).toBeUndefined();
  });
});

describe('bảo hành', () => {
  it.each([
    [2027, 2, '2027-02-28'],
    [2028, 2, '2028-02-29'],
    [2027, 4, '2027-04-30'],
    [2027, 12, '2027-12-31'],
  ])('tháng %i/%i gửi ngày cuối tháng', (year, month, expected) => {
    expect(warrantyDate('', { has: true, month, year })).toBe(expected);
  });

  it('không đụng ô thì giữ nguyên ngày cũ', () => {
    expect(warrantyDate('2027-03-15', null)).toBe('2027-03-15');
  });

  it('chọn lại đúng tháng cũ cũng giữ nguyên ngày cũ', () => {
    expect(warrantyDate('2027-03-15', initialWarranty('2027-03-15', today))).toBe('2027-03-15');
  });

  it('chọn Hết thì bỏ ngày', () => {
    expect(warrantyDate('2027-03-15', { has: false })).toBe('');
  });

  it('ngày đã qua hiện là Hết', () => {
    expect(initialWarranty('2020-05-01', today).has).toBe(false);
  });

  it('ngày hôm nay tính theo giờ Việt Nam', () => {
    expect(todayInVietnam(Date.parse('2026-12-23T18:00:00Z'))).toBe('2026-12-24');
  });
});

describe('listingChange: chỉ gửi trường thực sự đổi', () => {
  const listing = {
    category: 'WASHER',
    brand: 'LG',
    model: 'WM-1',
    purchaseYear: null,
    warrantyUntil: '2027-03-15',
    hasInvoice: false,
    description: null,
    photoKeys: ['a', 'b'],
  } as ResaleListing;
  const same = {
    category: 'WASHER' as const,
    brand: 'LG',
    model: 'WM-1',
    warrantyUntil: '2027-03-15',
    hasInvoice: false,
    description: '',
    photoKeys: ['a', 'b'],
  };

  it('không đổi gì thì rỗng', () => {
    expect(listingChange(listing, same)).toEqual({});
  });

  it('chỉ đổi mô tả', () => {
    expect(listingChange(listing, { ...same, description: 'Còn tốt' })).toEqual({
      description: 'Còn tốt',
    });
  });

  it('đổi ảnh bìa là đổi ảnh, xóa bảo hành gửi null', () => {
    expect(
      listingChange(listing, { ...same, photoKeys: ['b', 'a'], warrantyUntil: undefined }),
    ).toEqual({ photoKeys: ['b', 'a'], warrantyUntil: null });
  });
});

describe('self declared form', () => {
  const sofa = { ...emptyValues, category: 'FURNITURE' as const };
  it('asks for a name, a condition and three photos instead of brand and model', () => {
    expect(Object.keys(formErrors(sofa, 1)).sort()).toEqual(['condition', 'photos', 'title']);
    const filled = { ...sofa, title: 'Sofa nỉ', condition: 'GOOD' as const };
    expect(formErrors(filled, 3)).toEqual({});
    expect(toFields(filled)).toMatchObject({ title: 'Sofa nỉ', brand: undefined });
  });
});
