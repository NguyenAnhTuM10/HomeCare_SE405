/** Một món là sản phẩm của shop hoặc tin đồ cũ. Bảng nào gắn món cũng lưu bằng đúng hai cột này. */
import type { ItemRef } from '@homecare/shared';

export type ItemColumns = { productId: string | null; listingId: string | null };

export function itemColumns(ref?: ItemRef): ItemColumns {
  return {
    productId: ref?.kind === 'PRODUCT' ? ref.id : null,
    listingId: ref?.kind === 'LISTING' ? ref.id : null,
  };
}

export function refOf({ productId, listingId }: ItemColumns): ItemRef | undefined {
  if (productId) return { kind: 'PRODUCT', id: productId };
  if (listingId) return { kind: 'LISTING', id: listingId };
}
