/** Dựng cuộc trò chuyện và tin nhắn: người kia chỉ hiện bằng danh thiếp công khai, không có id tài khoản. */
import type {
  DirectMessage,
  DirectThread,
  MarketItemCard,
  PublicPerson,
  Relation,
} from '@homecare/shared';
import type { DirectMessage as MessageRow } from '../../../generated/prisma/client';
import type { ShopContact } from '../../shop';
import type { ThreadSummaryRow } from '../repository/direct.repository';

export function threadDto(
  row: ThreadSummaryRow,
  userId: string,
  other: { person: PublicPerson; relation: Relation; shop?: ShopContact },
): DirectThread {
  const { person, relation, shop } = other;
  return {
    id: row.id,
    person,
    shop: shop
      ? {
          id: shop.id,
          name: shop.name,
          logoPath: shop.logoPath,
          isMine: shop.ownerId === userId,
        }
      : null,
    canSend: row.shopId ? !!shop?.isOpen : relation === 'FRIENDS',
    lastMessage: row.messages[0]?.body ?? null,
    lastMessageAt: row.lastMessageAt?.toISOString() ?? null,
    unread: row._count.messages,
  };
}

export function messageDto(
  row: MessageRow,
  userId: string,
  item: MarketItemCard | null,
  post: DirectMessage['post'],
): DirectMessage {
  return {
    id: row.id,
    threadId: row.threadId,
    clientMessageId: row.clientMessageId,
    isMine: row.senderId === userId,
    body: row.body,
    item,
    post,
    readAt: row.readAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}
