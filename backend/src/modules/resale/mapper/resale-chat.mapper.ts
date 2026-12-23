/**
 * Layer mapper: đổi hàng DB của chat và đề nghị thành hợp đồng API (spec §7).
 * Không trả mã người dùng của bên kia; app chỉ cần biết ai là người mua, ai là người bán.
 * Spring: như lớp chuyển Entity → DTO, nhưng là hàm thường, không cần inject. Service gọi trước khi trả kết quả.
 */
import type { ResaleMessage, ResaleOffer, ResaleSide, ResaleThread } from '@homecare/shared';
import type { ResaleOffer as OfferRow } from '../../../generated/prisma/client';
import type { MessageRow, ThreadRow } from '../repository/resale-chat.repository';

import { photoIdOf } from './resale.mapper';

export function sideOf(thread: Pick<ThreadRow, 'sellerId'>, userId: string): ResaleSide {
  return thread.sellerId === userId ? 'SELLER' : 'BUYER';
}

export function toOffer(row: OfferRow): ResaleOffer {
  return {
    id: row.id,
    amount: row.amount,
    listingPrice: row.listingPrice,
    message: row.message,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    respondedAt: row.respondedAt?.toISOString() ?? null,
  };
}

export function toMessage(row: MessageRow, thread: Pick<ThreadRow, 'sellerId'>): ResaleMessage {
  return {
    id: row.id,
    threadId: row.threadId,
    senderSide: sideOf(thread, row.senderId),
    clientMessageId: row.clientMessageId,
    body: row.body,
    offer: row.offer && toOffer(row.offer),
    createdAt: row.createdAt.toISOString(),
    readAt: row.readAt?.toISOString() ?? null,
  };
}

// Service gom đủ dữ liệu trước (theo lô), mapper chỉ ghép.
export function toThread(
  row: ThreadRow,
  viewerId: string,
  parts: {
    otherName: string;
    mode: ResaleThread['mode'];
    available: boolean;
    last: MessageRow | undefined;
    unread: number;
    offer: OfferRow | undefined;
  },
): ResaleThread {
  const side = sideOf(row, viewerId);
  const { listing } = row;
  const { available, otherName, mode, last, unread, offer } = parts;
  const firstPhoto = listing.photoKeys[0];

  // §6.5: chủ tin giữ quyền đọc ảnh; người mua chỉ đọc ảnh khi tin còn hiện.
  return {
    id: row.id,
    side,
    otherName,
    mode,
    listing: {
      id: listing.id,
      brand: listing.brand,
      model: listing.model,
      askingPrice: listing.askingPrice,
      available,
      photo: firstPhoto && (available || side === 'SELLER') ? photoIdOf(firstPhoto) : null,
    },
    lastMessage: last
      ? {
          body: last.body,
          senderSide: sideOf(row, last.senderId),
          createdAt: last.createdAt.toISOString(),
        }
      : null,
    unreadCount: unread,
    activeOffer: offer ? toOffer(offer) : null,
  };
}
