/** Dựng cuộc trò chuyện và tin nhắn: người kia chỉ hiện bằng danh thiếp công khai, không có id tài khoản. */
import type {
  DirectCipher,
  DirectKey,
  DirectMessage,
  DirectThread,
  MarketItemCard,
  PublicPerson,
} from '@homecare/shared';
import type {
  DirectKey as KeyRow,
  DirectMessage as MessageRow,
} from '../../../generated/prisma/client';
import type { ShopContact } from '../../shop';
import type { ThreadState } from '../domain/direct-policy';
import type { ThreadSummaryRow } from '../repository/direct.repository';

export function threadDto(
  row: ThreadSummaryRow,
  userId: string,
  other: { person: PublicPerson; state: ThreadState; shop?: ShopContact },
): DirectThread {
  const { person, state, shop } = other;
  const last = row.messages[0];
  const cipher = last ? cipherOf(last) : null;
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
    ...state,
    lastMessage: cipher ? null : (last?.body ?? null),
    lastMessageCipher: cipher && {
      cipher,
      clientMessageId: last.clientMessageId,
      isMine: last.senderId === userId,
    },
    lastMessageAt: row.lastMessageAt?.toISOString() ?? null,
    unread: row._count.messages,
  };
}

/** Cột jsonb chỉ được ghi từ đầu vào đã qua `directCipherSchema`. */
const cipherOf = (row: MessageRow) => (row.cipher as DirectCipher | null) ?? null;

export const keyDto = ({ keyId, publicKey, createdAt }: KeyRow): DirectKey => ({
  keyId,
  publicKey,
  createdAt: createdAt.toISOString(),
});

export function messageDto(
  row: MessageRow,
  userId: string,
  extra: {
    item: MarketItemCard | null;
    post: DirectMessage['post'];
    /** Lời mời chưa được chấp nhận: người gửi không được biết người kia đã đọc. */
    hideReadAt: boolean;
  },
): DirectMessage {
  const { item, post, hideReadAt } = extra;
  const isMine = row.senderId === userId;
  return {
    id: row.id,
    threadId: row.threadId,
    clientMessageId: row.clientMessageId,
    isMine,
    body: row.body,
    cipher: cipherOf(row),
    item,
    post,
    readAt: hideReadAt && isMine ? null : (row.readAt?.toISOString() ?? null),
    createdAt: row.createdAt.toISOString(),
  };
}
