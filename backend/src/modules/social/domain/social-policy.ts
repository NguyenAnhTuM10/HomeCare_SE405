/** Luật thuần cho tham chiếu món; tên và quan hệ nằm ở module people. */
import type { ItemRef } from '@homecare/shared';

export { publicName, relationOf } from '../../people';

export function itemColumns(ref?: ItemRef) {
  return {
    productId: ref?.kind === 'PRODUCT' ? ref.id : null,
    listingId: ref?.kind === 'LISTING' ? ref.id : null,
  };
}

export function refOf({
  productId,
  listingId,
}: ReturnType<typeof itemColumns>): ItemRef | undefined {
  if (productId) return { kind: 'PRODUCT', id: productId };
  if (listingId) return { kind: 'LISTING', id: listingId };
}
