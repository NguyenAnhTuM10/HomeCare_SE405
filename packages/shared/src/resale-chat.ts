/**
 * Hợp đồng chat và trả giá đồ cũ giữa hai khách (docs/specs/resale.md mục 4.2, 6.8, 6.9, 7).
 * Tách khỏi chat của lịch hẹn: ở đây không che số điện thoại và không gắn với KTV.
 * Gửi qua REST; tin mới và đề nghị đổi trạng thái tới qua socket, mất kết nối thì tải lại bằng REST.
 */
import { z } from 'zod';
import { RESALE_PRICE_MAX, RESALE_PRICE_MIN } from './resale';

export const RESALE_MESSAGE_MAX_LENGTH = 1000;
export const RESALE_OFFER_NOTE_MAX = 50;
// Mục 6.9: thấp nhất 50% giá đăng, tối đa 3 lần trong 24 giờ cho mỗi tin.
export const RESALE_OFFER_MIN_PERCENT = 50;
export const RESALE_OFFER_MAX_PER_DAY = 3;
export const RESALE_OFFER_QUICK_PERCENTS = [5, 10, 15] as const;

// Giá thấp nhất được trả cho một tin; app và server dùng chung để không lệch cách làm tròn.
export function minResaleOffer(askingPrice: number): number {
  return Math.max(RESALE_PRICE_MIN, Math.ceil((askingPrice * RESALE_OFFER_MIN_PERCENT) / 100));
}

const money = z.number().int().nonnegative();
export const resaleSideSchema = z.enum(['BUYER', 'SELLER']);
export type ResaleSide = z.infer<typeof resaleSideSchema>;

export const RESALE_OFFER_STATUSES = ['PENDING', 'ACCEPTED', 'DECLINED', 'CLOSED'] as const;
export const resaleOfferStatusSchema = z.enum(RESALE_OFFER_STATUSES);
export type ResaleOfferStatus = z.infer<typeof resaleOfferStatusSchema>;

export const resaleOfferSchema = z
  .object({
    id: z.uuid(),
    amount: money,
    // Giá đăng lúc trả giá; tin đổi giá thì đề nghị tự đóng.
    listingPrice: money,
    message: z.string().nullable(),
    status: resaleOfferStatusSchema,
    createdAt: z.iso.datetime(),
    respondedAt: z.iso.datetime().nullable(),
  })
  .strict();
export type ResaleOffer = z.infer<typeof resaleOfferSchema>;

// Một dòng trong khung chat. `offer` khác null thì vẽ thẻ trả giá thay cho bong bóng chữ.
export const resaleMessageSchema = z
  .object({
    id: z.uuid(),
    threadId: z.uuid(),
    senderSide: resaleSideSchema,
    clientMessageId: z.uuid(),
    body: z.string(),
    offer: resaleOfferSchema.nullable(),
    createdAt: z.iso.datetime(),
    readAt: z.iso.datetime().nullable(),
  })
  .strict();
export type ResaleMessage = z.infer<typeof resaleMessageSchema>;

export const resaleThreadSchema = z
  .object({
    id: z.uuid(),
    // Vai của người đang xem.
    side: resaleSideSchema,
    otherName: z.string(),
    // READ_ONLY: tin bị treo hoặc một bên bị khóa, chỉ xem lại được (mục 6.8).
    mode: z.enum(['OPEN', 'READ_ONLY']),
    listing: z
      .object({
        id: z.uuid(),
        brand: z.string(),
        model: z.string(),
        askingPrice: money.nullable(),
        // Tin còn hiện với người mua hay không; ẩn thì vẫn nhắn được nhưng không trả giá được.
        available: z.boolean(),
        // null khi người xem không còn quyền đọc ảnh của tin đã ẩn.
        photo: z.uuid().nullable(),
      })
      .strict(),
    lastMessage: z
      .object({ body: z.string(), senderSide: resaleSideSchema, createdAt: z.iso.datetime() })
      .strict()
      .nullable(),
    unreadCount: z.number().int().nonnegative(),
    // Đề nghị đang PENDING hoặc ACCEPTED của cuộc trò chuyện này.
    activeOffer: resaleOfferSchema.nullable(),
  })
  .strict();
export type ResaleThread = z.infer<typeof resaleThreadSchema>;

export const resaleThreadsQuerySchema = z
  .object({
    cursor: z.string().min(1).max(200).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();
export type ResaleThreadsQuery = z.infer<typeof resaleThreadsQuerySchema>;
export const resaleThreadPageSchema = z
  .object({ items: z.array(resaleThreadSchema), nextCursor: z.string().nullable() })
  .strict();
export type ResaleThreadPage = z.infer<typeof resaleThreadPageSchema>;

// Mới nhất trước; `before` là id tin cũ nhất đã tải.
export const resaleMessagesQuerySchema = z
  .object({
    before: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(30),
  })
  .strict();
export type ResaleMessagesQuery = z.infer<typeof resaleMessagesQuerySchema>;
export const resaleMessagePageSchema = z
  .object({ items: z.array(resaleMessageSchema), nextCursor: z.uuid().nullable() })
  .strict();
export type ResaleMessagePage = z.infer<typeof resaleMessagePageSchema>;

// Mục 6.8: app tự tạo `clientMessageId`, gửi lại cùng mã thì server trả đúng tin cũ.
export const sendResaleMessageSchema = z
  .object({
    clientMessageId: z.uuid(),
    body: z.string().trim().min(1).max(RESALE_MESSAGE_MAX_LENGTH),
  })
  .strict();
export type SendResaleMessageInput = z.infer<typeof sendResaleMessageSchema>;

export const markResaleReadSchema = z.object({ upToMessageId: z.uuid() }).strict();
export type MarkResaleReadInput = z.infer<typeof markResaleReadSchema>;
export const resaleUnreadSchema = z
  .object({ unreadCount: z.number().int().nonnegative() })
  .strict();
export type ResaleUnread = z.infer<typeof resaleUnreadSchema>;

// `POST /resale/listings/:id/offers`, kèm Idempotency-Key. Chưa có cuộc trò chuyện thì server mở luôn.
export const createResaleOfferSchema = z
  .object({
    amount: z.number().int().min(RESALE_PRICE_MIN).max(RESALE_PRICE_MAX),
    message: z.string().trim().min(1).max(RESALE_OFFER_NOTE_MAX).optional(),
  })
  .strict();
export type CreateResaleOfferInput = z.infer<typeof createResaleOfferSchema>;

// Payload của sự kiện socket `resale.offer_updated`; `resale.message_created` gửi nguyên `ResaleMessage`.
export const resaleOfferUpdatedSchema = z
  .object({ threadId: z.uuid(), offer: resaleOfferSchema })
  .strict();
export type ResaleOfferUpdated = z.infer<typeof resaleOfferUpdatedSchema>;
