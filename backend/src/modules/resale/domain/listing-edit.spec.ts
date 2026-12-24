// Test unit domain sửa hồ sơ (spec mục 5): mô tả lưu được ở mọi trạng thái trừ INSPECTING, không mất phiếu.
import { RESALE_LISTING_STATUSES } from '@homecare/shared';
import { planListingEdit } from './listing-edit';

const current = {
  status: 'PUBLISHED' as const,
  askingPrice: 500_000,
  category: 'WASHER' as const,
  brand: 'LG',
  model: 'M1',
  photoKeys: ['a'],
  purchaseYear: 2020,
  warrantyUntil: '2030-01-01',
  hasInvoice: true,
  description: 'Máy còn tốt',
};

describe('planListingEdit: mô tả', () => {
  it.each(RESALE_LISTING_STATUSES.filter((status) => status !== 'INSPECTING'))(
    'chỉ đổi mô tả ở trạng thái %s thì lưu, không đụng phiếu',
    (status) => {
      expect(planListingEdit({ ...current, status }, { description: 'Bán vì chuyển nhà' })).toEqual(
        {
          identityChanged: false,
          papersChanged: false,
          priceChanged: false,
          descriptionChanged: true,
          needsPhotoCheck: false,
        },
      );
    },
  );

  it('đang kiểm định thì vẫn từ chối', () => {
    expect(planListingEdit({ ...current, status: 'INSPECTING' }, { description: 'x' })).toBeNull();
  });

  it.each([
    ['gửi lại nguyên văn', 'Máy còn tốt', 'Máy còn tốt'],
    ['xóa khi đang trống', '', null],
    ['gửi null khi đang trống', null, null],
  ])('%s thì không tính là đổi', (_name, next, stored) => {
    expect(
      planListingEdit({ ...current, description: stored }, { description: next })
        ?.descriptionChanged,
    ).toBe(false);
  });

  it('xóa mô tả đang có thì tính là đổi', () => {
    expect(planListingEdit(current, { description: null })?.descriptionChanged).toBe(true);
  });
});
