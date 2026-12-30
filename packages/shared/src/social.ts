/**
 * Hợp đồng mạng xã hội (docs/specs/market.md mục 4, 5): trang cá nhân, theo dõi, Trưng bày, lượt bấm giới thiệu, nhắn tin riêng.
 * Người khác chỉ thấy `publicId` và tên tự đặt; không bao giờ trả id tài khoản, email, số điện thoại hay địa chỉ.
 */
import { z } from 'zod';
import { itemRefSchema, marketItemCardSchema } from './market';

const iso = z.iso.datetime();
const cursorQuery = {
  cursor: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(40).default(20),
};
export const socialCursorQuerySchema = z.object(cursorQuery).strict();
export type SocialCursorQuery = z.infer<typeof socialCursorQuerySchema>;

/** Người như hiện ở bài viết, bình luận, tin nhắn. */
export const publicPersonSchema = z
  .object({
    publicId: z.uuid(),
    name: z.string(),
    avatarPath: z.string().nullable(),
    isTechnician: z.boolean(),
  })
  .strict();
export type PublicPerson = z.infer<typeof publicPersonSchema>;

/** Quan hệ của người đang xem với trang này; hai bên cùng theo dõi là `FRIENDS`. */
export const RELATIONS = ['SELF', 'NONE', 'FOLLOWING', 'FOLLOWS_ME', 'FRIENDS'] as const;
export const relationSchema = z.enum(RELATIONS);
export type Relation = z.infer<typeof relationSchema>;

/**
 * Người làm nội dung: trên 50 người theo dõi (market.md mục 5). Chỉ họ có Trưng bày và nhận hoa hồng giới thiệu;
 * khách thường không thấy phần này. Server kiểm ở mọi chỗ, app chỉ ẩn hiện.
 */
export const CREATOR_MIN_FOLLOWERS = 50;
export const isCreator = (followerCount: number): boolean => followerCount > CREATOR_MIN_FOLLOWERS;

export const socialProfileSchema = publicPersonSchema
  .extend({
    bio: z.string(),
    coverPath: z.string().nullable(),
    shopId: z.uuid().nullable(),
    relation: relationSchema,
    postCount: z.number().int().nonnegative(),
    followerCount: z.number().int().nonnegative(),
    followingCount: z.number().int().nonnegative(),
    likeCount: z.number().int().nonnegative(),
    isCreator: z.boolean(),
  })
  .strict();
export type SocialProfile = z.infer<typeof socialProfileSchema>;

export const updateSocialProfileSchema = z
  .object({
    displayName: z.string().trim().min(2, 'Tên hiển thị tối thiểu 2 ký tự').max(40),
    bio: z.string().trim().max(200),
    avatarKey: z.string().min(1).max(200).nullable(),
    coverKey: z.string().min(1).max(200).nullable(),
  })
  .partial()
  .strict();
export type UpdateSocialProfileInput = z.infer<typeof updateSocialProfileSchema>;
// `POST /social/photos` (multipart, trường `photo`).
export const socialPhotoUploadSchema = z.object({ photoKey: z.string() }).strict();
export type SocialPhotoUpload = z.infer<typeof socialPhotoUploadSchema>;

export const followResultSchema = z
  .object({ relation: relationSchema, followerCount: z.number().int().nonnegative() })
  .strict();
export type FollowResult = z.infer<typeof followResultSchema>;
export const personPageSchema = z
  .object({
    items: z.array(publicPersonSchema.extend({ relation: relationSchema }).strict()),
    nextCursor: z.string().nullable(),
  })
  .strict();
export type PersonPage = z.infer<typeof personPageSchema>;

// ---- Trưng bày ----
export const SHOWCASE_MAX = 100;
export const showcaseEntrySchema = z
  .object({ id: z.uuid(), item: marketItemCardSchema, addedAt: iso })
  .strict();
export type ShowcaseEntry = z.infer<typeof showcaseEntrySchema>;
export const showcasePageSchema = z
  .object({ items: z.array(showcaseEntrySchema), nextCursor: z.string().nullable() })
  .strict();
export type ShowcasePage = z.infer<typeof showcasePageSchema>;
export const addShowcaseItemSchema = z.object({ item: itemRefSchema }).strict();
export type AddShowcaseItemInput = z.infer<typeof addShowcaseItemSchema>;

// ---- Lượt bấm giới thiệu ----
/** App gọi khi mở món từ bài viết hoặc Trưng bày. Server tự tìm người giới thiệu, app không khai được. */
export const recordReferralSchema = z
  .object({
    item: itemRefSchema,
    source: z.discriminatedUnion('type', [
      z.object({ type: z.literal('POST'), postId: z.uuid() }).strict(),
      z.object({ type: z.literal('SHOWCASE'), publicId: z.uuid() }).strict(),
    ]),
  })
  .strict();
export type RecordReferralInput = z.infer<typeof recordReferralSchema>;

// ---- Nhắn tin riêng: giữa người theo dõi nhau, hoặc giữa khách và gian hàng ----
export const DIRECT_MESSAGE_MAX = 1000;
/** Số tin người gửi lời mời nhắn được khi người kia chưa chấp nhận. */
export const MESSAGE_REQUEST_MAX = 3;
export const DIRECT_THREAD_STATUSES = [
  'OPEN',
  'REQUEST_SENT',
  'REQUEST_RECEIVED',
  'READ_ONLY',
] as const;
export type DirectThreadStatus = (typeof DIRECT_THREAD_STATUSES)[number];
// Người mình đang theo dõi hoặc bạn bè mở bằng `publicId`; hỏi mua thì mở bằng `shopId`; chủ gian hàng nhắn người đang giới thiệu món của mình
// thì mở bằng `postId` của bài đó. Hai cách sau không cần kết bạn trước.
export const openDirectThreadSchema = z
  .object({
    publicId: z.uuid().optional(),
    shopId: z.uuid().optional(),
    postId: z.uuid().optional(),
  })
  .strict()
  .refine(
    (input) => [input.publicId, input.shopId, input.postId].filter(Boolean).length === 1,
    'Chọn một người, một gian hàng hoặc một bài viết',
  );
export type OpenDirectThreadInput = z.infer<typeof openDirectThreadSchema>;
export const sendDirectMessageSchema = z
  .object({
    clientMessageId: z.uuid(),
    body: z.string().trim().max(DIRECT_MESSAGE_MAX).default(''),
    // Gửi kèm một món đồ hoặc một bài viết; người nhận thấy thẻ dựng lại lúc đọc.
    item: itemRefSchema.optional(),
    postId: z.uuid().optional(),
  })
  .strict()
  .refine((m) => m.body.length > 0 || m.item || m.postId, 'Vui lòng nhập tin nhắn');
export type SendDirectMessageInput = z.input<typeof sendDirectMessageSchema>;

export const directMessageSchema = z
  .object({
    id: z.uuid(),
    threadId: z.uuid(),
    clientMessageId: z.uuid(),
    isMine: z.boolean(),
    body: z.string(),
    item: marketItemCardSchema.nullable(),
    post: z.object({ id: z.uuid(), excerpt: z.string() }).strict().nullable(),
    readAt: iso.nullable(),
    createdAt: iso,
  })
  .strict();
export type DirectMessage = z.infer<typeof directMessageSchema>;
export const directMessagePageSchema = z
  .object({ items: z.array(directMessageSchema), nextCursor: z.string().nullable() })
  .strict();
export type DirectMessagePage = z.infer<typeof directMessagePageSchema>;
export const directThreadSchema = z
  .object({
    id: z.uuid(),
    person: publicPersonSchema,
    // Có giá trị khi đây là cuộc hỏi mua với gian hàng; `isMine` là góc nhìn của chủ shop.
    shop: z
      .object({
        id: z.uuid(),
        name: z.string(),
        logoPath: z.string().nullable(),
        isMine: z.boolean(),
      })
      .strict()
      .nullable(),
    // Cuộc của gian hàng chỉ có `OPEN` hoặc `READ_ONLY`.
    status: z.enum(DIRECT_THREAD_STATUSES),
    // Số tin còn gửi được khi `REQUEST_SENT`, ngoài ra là null.
    requestLeft: z.number().int().nonnegative().nullable(),
    // Đúng khi `OPEN`, hoặc `REQUEST_SENT` còn lượt.
    canSend: z.boolean(),
    lastMessage: z.string().nullable(),
    lastMessageAt: iso.nullable(),
    unread: z.number().int().nonnegative(),
  })
  .strict();
export type DirectThread = z.infer<typeof directThreadSchema>;
export const directThreadListSchema = z.array(directThreadSchema);
/** Báo qua socket `ServerEvent.DIRECT_MESSAGE_CREATED`: chỉ có id, app tự tải tin mới. */
export const directMessageEventSchema = z
  .object({ threadId: z.uuid(), messageId: z.uuid() })
  .strict();
export type DirectMessageEvent = z.infer<typeof directMessageEventSchema>;
/** Báo qua socket `ServerEvent.DIRECT_THREAD_UPDATED` khi lời mời được chấp nhận. */
export const directThreadEventSchema = z.object({ threadId: z.uuid() }).strict();
export type DirectThreadEvent = z.infer<typeof directThreadEventSchema>;
