/** Luật thuần của sản phẩm và tồn kho, không đụng database. */
import { AppException } from '../../../common/http/app.exception';

/** Khoảng giá hiện trên thẻ món, luôn tính lại từ các phân loại. */
export function priceBounds(variants: { price: number }[]) {
  const prices = variants.map((variant) => variant.price);
  return { priceMin: Math.min(...prices), priceMax: Math.max(...prices) };
}

export function assertNewLabel(variants: { label: string }[], label: string) {
  if (variants.some((variant) => variant.label.toLowerCase() === label.toLowerCase()))
    throw new AppException('VALIDATION_FAILED', 'Tên phân loại bị trùng', 400);
}

/** Mọi nơi khóa phân loại theo cùng thứ tự id để hai đơn không chờ chéo nhau. */
export function inLockOrder<T extends { variantId: string }>(lines: T[]) {
  return [...lines].sort((a, b) => a.variantId.localeCompare(b.variantId));
}

export function assertPositiveQuantities(lines: { qty: number }[]) {
  if (lines.some(({ qty }) => !Number.isSafeInteger(qty) || qty <= 0))
    throw new AppException('VALIDATION_FAILED', 'Số lượng phải là số nguyên dương', 400);
}
