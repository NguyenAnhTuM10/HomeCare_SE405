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
  | 'description'
  | 'title'
  | 'condition'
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
    description,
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

  // §5: mô tả chỉ là lời giới thiệu, sửa được cả khi đang đăng và không đụng tới phiếu; rỗng coi như không có.
  const descriptionChanged =
    (description !== undefined && (description || null) !== current.description) ||
    (input.title !== undefined && input.title !== current.title) ||
    (input.condition !== undefined && input.condition !== current.condition);

  if (current.status === 'PUBLISHED' && (identityChanged || papersChanged)) return null;
  if (priceChanged && !['READY', 'PUBLISHED', 'HIDDEN'].includes(current.status)) return null;

  return {
    identityChanged,
    papersChanged,
    priceChanged,
    descriptionChanged,
    needsPhotoCheck: identityChanged && photoKeys !== undefined,
  };
}
