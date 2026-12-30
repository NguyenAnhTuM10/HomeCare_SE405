/** Luật thuần của bảng tin "Dành cho bạn" (spec cộng đồng mục 6): chữ lý do. Không import React hay API. */
import { HOME_CATEGORY_LABELS, type PostReason } from '@homecare/shared';

export type Feed = 'FOR_YOU' | 'FOLLOWING';

/** Vì sao thấy bài này. Trống là bài mới hoặc đang được nhiều người thích, không cần giải thích. */
export function postReasonText(reason: PostReason | null): string {
  if (!reason) return '';
  return {
    FRIEND: 'Bạn bè của bạn',
    FOLLOWING: 'Người bạn theo dõi',
    FRIENDS_LIKED: 'Người bạn theo dõi đã thích',
    INTEREST: reason.category
      ? `Vì bạn quan tâm ${HOME_CATEGORY_LABELS[reason.category].toLowerCase()}`
      : '',
    AUTHOR: 'Bạn hay tương tác với người này',
    TOPIC: 'Loại bài bạn hay đọc',
  }[reason.code];
}
