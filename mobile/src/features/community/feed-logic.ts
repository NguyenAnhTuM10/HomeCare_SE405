/** Luật thuần của bảng tin "Dành cho bạn" (spec cộng đồng mục 6): chữ lý do. Không import React hay API. */
import { HOME_CATEGORY_LABELS, type PostReason } from '@homecare/shared';

export type Feed = 'FOR_YOU' | 'FOLLOWING';

/** Vì sao thấy bài này. Trống là bài mới hoặc đang được nhiều người thích, không cần giải thích. */
export function postReasonText(reason: PostReason | null): string {
  if (!reason) return '';
  const category = reason.category && HOME_CATEGORY_LABELS[reason.category].toLowerCase();
  // Theo dõi, tương tác và loại bài không ghi chữ cho gọn bảng tin.
  return {
    CART_ITEM: 'Món trong giỏ của bạn',
    CART_SIMILAR: category ? `Vì bạn vừa thêm ${category} vào giỏ` : '',
    FRIEND: 'Bạn bè của bạn',
    FRIENDS_LIKED: 'Người bạn theo dõi đã thích',
    INTEREST: category ? `Vì bạn quan tâm ${category}` : '',
    FOLLOWING: '',
    AUTHOR: '',
    TOPIC: '',
  }[reason.code];
}
