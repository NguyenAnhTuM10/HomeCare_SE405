/**
 * Domain §5: xác định thay đổi thực tế của hồ sơ.
 * Service sửa tin tính lại sau khi chờ kho để không vô hiệu nhầm phiếu.
 */
import type { ResaleListing, UpdateResaleListingInput } from '@homecare/shared';

type ListingRow = Pick<
  ResaleListing,
  | 'status'
  | 'askingPrice'
  | 'category'
  | 'brand'
  | 'model'
  | 'photoKeys'
  | 'purchaseYear'
  | 'warrantyUntil'
  | 'hasInvoice'
>;

export function planListingEdit(current: ListingRow, input: UpdateResaleListingInput) {
  if (current.status === 'INSPECTING') return null;

  const {
    category,
    brand,
    model,
    photoKeys,
    purchaseYear,
    warrantyUntil,
    hasInvoice,
    askingPrice,
  } = input;
  // §5: gửi lại giá trị cũ không làm mất phiếu hoặc nhãn đã kiểm.
  const identityChanged =
    (category !== undefined && category !== current.category) ||
    (brand !== undefined && brand !== current.brand) ||
    (model !== undefined && model !== current.model) ||
    (photoKeys !== undefined &&
      (photoKeys.length !== current.photoKeys.length ||
        photoKeys.some((key, i) => key !== current.photoKeys[i])));
  const papersChanged =
    (purchaseYear !== undefined && purchaseYear !== current.purchaseYear) ||
    (warrantyUntil !== undefined && warrantyUntil !== current.warrantyUntil) ||
    (hasInvoice !== undefined && hasInvoice !== current.hasInvoice);
  const priceChanged = askingPrice !== undefined && askingPrice !== current.askingPrice;

  if (current.status === 'PUBLISHED' && (identityChanged || papersChanged)) return null;
  if (priceChanged && !['READY', 'PUBLISHED', 'HIDDEN'].includes(current.status)) return null;

  return {
    identityChanged,
    papersChanged,
    priceChanged,
    needsPhotoCheck: identityChanged && photoKeys !== undefined,
  };
}
