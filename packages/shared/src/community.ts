/**
 * Hợp đồng Cộng đồng (docs/specs/community.md): khách và KTV đăng bài, bình luận, thích, báo cáo;
 * admin ẩn hoặc hiện lại. Mọi schema `.strict()`. Tác giả, vai trò, số lượt và trạng thái do server quyết.
 * Không trường nào ở đây chứa id tài khoản, email, số điện thoại hay khóa ảnh của người khác.
 * Đợt 2 (docs/specs/market.md mục 4): bài video, gắn một món đồ, bảng tin người đang theo dõi.
 */
import { z } from 'zod';
import { itemRefSchema, marketItemCardSchema } from './market';
import { publicPersonSchema, relationSchema } from './social';

/** Cẩm nang, khoe nhà, chuyện nhà, hỏi đáp, trước và sau. Loại bài không liên quan tới việc có gắn món hay không. */
export const COMMUNITY_TOPICS = ['TIP', 'HOME_TOUR', 'DAILY', 'QUESTION', 'BEFORE_AFTER'] as const;
export const communityTopicSchema = z.enum(COMMUNITY_TOPICS);
export type CommunityTopic = z.infer<typeof communityTopicSchema>;

/** Nhóm dịch vụ gắn vào bài để người đọc đặt ngay; kiểm định đồ cũ có luồng riêng nên không nhận. */
export const COMMUNITY_SERVICE_DOMAINS = ['CLEANING', 'REPAIR', 'APPLIANCE'] as const;
export const communityServiceDomainSchema = z.enum(COMMUNITY_SERVICE_DOMAINS);
export type CommunityServiceDomain = z.infer<typeof communityServiceDomainSchema>;

export const COMMUNITY_TITLE_MAX = 120;
export const COMMUNITY_BODY_MIN = 10;
export const COMMUNITY_BODY_MAX = 2000;
export const COMMUNITY_COMMENT_MAX = 1000;
export const COMMUNITY_PHOTOS_MAX = 4;
export const COMMUNITY_VIDEO_MAX_SECONDS = 60;
export const COMMUNITY_VIDEO_MAX_BYTES = 30 * 1024 * 1024;
export const COMMUNITY_POSTS_PER_HOUR = 5;
export const COMMUNITY_COMMENTS_PER_HOUR = 30;

// `POST /community/photos` (multipart, trường `photo`): server tự đặt khóa theo người tải.
export const communityPhotoUploadSchema = z.object({ photoKey: z.string() }).strict();
export type CommunityPhotoUpload = z.infer<typeof communityPhotoUploadSchema>;

/**
 * `POST /community/videos` (multipart, trường `video`): server lưu bản gốc rồi xử lý ở worker (bỏ metadata, tạo ảnh bìa).
 * App hỏi lại `GET /community/videos/:id` tới khi `READY`; đăng bài được ngay khi `PROCESSING`, người khác chỉ thấy khi `READY`.
 */
export const COMMUNITY_VIDEO_STATUSES = ['PROCESSING', 'READY', 'FAILED'] as const;
export const communityVideoUploadSchema = z
  .object({ videoId: z.uuid(), status: z.enum(COMMUNITY_VIDEO_STATUSES) })
  .strict();
export type CommunityVideoUpload = z.infer<typeof communityVideoUploadSchema>;

/** `GET /community/videos/:id`: chủ video hỏi đã nén xong chưa; `failReason` chỉ có khi hỏng. */
export const communityVideoStatusSchema = communityVideoUploadSchema.extend({
  failReason: z.string().optional(),
});

export const createCommunityPostSchema = z
  .object({
    topic: communityTopicSchema.default('TIP'),
    // Tiêu đề cho bài dài kiểu cẩm nang; bài ngắn bỏ trống.
    title: z.string().trim().min(1).max(COMMUNITY_TITLE_MAX).optional(),
    body: z
      .string()
      .trim()
      .min(COMMUNITY_BODY_MIN, `Nội dung tối thiểu ${COMMUNITY_BODY_MIN} ký tự`)
      .max(COMMUNITY_BODY_MAX, `Nội dung tối đa ${COMMUNITY_BODY_MAX} ký tự`),
    serviceDomain: communityServiceDomainSchema.optional(),
    photoKeys: z
      .array(z.string().min(1).max(200))
      .max(COMMUNITY_PHOTOS_MAX)
      .refine((keys) => new Set(keys).size === keys.length, 'Khóa ảnh bị trùng')
      .default([]),
    videoId: z.uuid().optional(),
    // Món đồ gắn vào bài: hàng của mình hoặc của người khác; server kiểm còn hiện trên chợ.
    item: itemRefSchema.optional(),
  })
  .strict()
  .refine((post) => !(post.videoId && post.photoKeys.length > 0), {
    message: 'Chọn video hoặc ảnh, không chọn cả hai',
    path: ['videoId'],
  });
export type CreateCommunityPostInput = z.input<typeof createCommunityPostSchema>;

// Chuỗi `cursor` do server trả về, app không tự dựng.
const cursorQuery = {
  cursor: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
};
export const communityPostsQuerySchema = z
  .object({
    topic: communityTopicSchema.optional(),
    // VIDEO dùng cho màn lướt dọc; bỏ trống là cả hai loại.
    kind: z.enum(['POST', 'VIDEO']).optional(),
    feed: z.enum(['ALL', 'FOLLOWING']).default('ALL'),
    // Bài của một người, dùng ở trang cá nhân.
    author: z.uuid().optional(),
    ...cursorQuery,
  })
  .strict();
export type CommunityPostsQuery = z.infer<typeof communityPostsQuerySchema>;
export const communityCommentsQuerySchema = z.object(cursorQuery).strict();
export type CommunityCommentsQuery = z.infer<typeof communityCommentsQuerySchema>;

/** Tên tự đặt ở trang cá nhân; chưa đặt thì khách hiện "Khang N.", KTV hiện đủ tên. */
const authorSchema = publicPersonSchema;

/** `path` đã ký, dùng thẳng làm nguồn phát (trình phát web không gửi được token) và hết hạn sau 1 giờ. */
export const communityVideoSchema = z
  .object({
    status: z.enum(COMMUNITY_VIDEO_STATUSES),
    path: z.string().nullable(),
    posterPath: z.string().nullable(),
    durationSeconds: z.number().nonnegative().nullable(),
    width: z.number().int().positive().nullable(),
    height: z.number().int().positive().nullable(),
  })
  .strict();
export type CommunityVideo = z.infer<typeof communityVideoSchema>;

const postFields = {
  id: z.uuid(),
  topic: communityTopicSchema,
  title: z.string().nullable(),
  // Đã che số điện thoại.
  body: z.string(),
  serviceDomain: communityServiceDomainSchema.nullable(),
  // photoId, đọc ở `/community/media/:postId/:photoId`.
  photos: z.array(z.uuid()),
  author: authorSchema,
  video: communityVideoSchema.nullable(),
  item: marketItemCardSchema.nullable(),
  // Bài gắn món của người khác: luôn hiện dòng "Tác giả có thể nhận hoa hồng".
  affiliate: z.boolean(),
  viewCount: z.number().int().nonnegative(),
  likeCount: z.number().int().nonnegative(),
  commentCount: z.number().int().nonnegative(),
  createdAt: z.iso.datetime(),
};

export const communityPostSchema = z
  .object({
    ...postFields,
    isMine: z.boolean(),
    likedByMe: z.boolean(),
    // Quan hệ của người đọc với tác giả, để hiện nút Theo dõi ngay trên bài.
    relation: relationSchema,
    // Chỉ chủ bài mới nhận được bài có `hidden: true`; người khác nhận 404.
    hidden: z.boolean(),
  })
  .strict();
export type CommunityPost = z.infer<typeof communityPostSchema>;
export const communityPostPageSchema = z
  .object({ items: z.array(communityPostSchema), nextCursor: z.string().nullable() })
  .strict();
export type CommunityPostPage = z.infer<typeof communityPostPageSchema>;

export const createCommunityCommentSchema = z
  .object({
    body: z.string().trim().max(COMMUNITY_COMMENT_MAX).default(''),
    // Bình luận đang được trả lời; server tự xếp vào đúng nhánh.
    replyTo: z.uuid().optional(),
    // Món đang bán trên chợ, để chỉ cho nhau chỗ mua. Bình luận không tính hoa hồng.
    item: itemRefSchema.optional(),
  })
  .strict()
  .refine((comment) => comment.body.length > 0 || comment.item, {
    message: 'Vui lòng nhập bình luận',
    path: ['body'],
  });
export type CreateCommunityCommentInput = z.input<typeof createCommunityCommentSchema>;
export const communityCommentSchema = z
  .object({
    id: z.uuid(),
    body: z.string(),
    author: authorSchema,
    // Chỉ một tầng trả lời: trả lời một câu trả lời thì vẫn nằm dưới bình luận gốc, kèm tên người được trả lời.
    parentId: z.uuid().nullable(),
    replyToName: z.string().nullable(),
    item: marketItemCardSchema.nullable(),
    isMine: z.boolean(),
    createdAt: z.iso.datetime(),
  })
  .strict();
export type CommunityComment = z.infer<typeof communityCommentSchema>;
export const communityCommentPageSchema = z
  .object({ items: z.array(communityCommentSchema), nextCursor: z.string().nullable() })
  .strict();
export type CommunityCommentPage = z.infer<typeof communityCommentPageSchema>;

// `PUT` và `DELETE /community/posts/:id/like` trả cùng dạng, gọi lại nhiều lần vẫn một kết quả.
export const communityLikeSchema = z
  .object({ liked: z.boolean(), likeCount: z.number().int().nonnegative() })
  .strict();
export type CommunityLike = z.infer<typeof communityLikeSchema>;

export const reportCommunityPostSchema = z
  .object({ reason: z.string().trim().min(3, 'Vui lòng ghi lý do').max(300) })
  .strict();
export type ReportCommunityPostInput = z.infer<typeof reportCommunityPostSchema>;

// ---- Admin: `/admin/community/posts` ----
export const COMMUNITY_ADMIN_FILTERS = ['REPORTED', 'HIDDEN', 'ALL'] as const;
export const adminCommunityQuerySchema = z
  .object({
    filter: z.enum(COMMUNITY_ADMIN_FILTERS).default('REPORTED'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();
export type AdminCommunityQuery = z.infer<typeof adminCommunityQuerySchema>;

export const adminCommunityPostSchema = z
  .object({
    ...postFields,
    hidden: z.boolean(),
    hiddenReason: z.string().nullable(),
    // Báo cáo chưa xử lý; không nêu tên người báo.
    openReports: z.array(z.object({ reason: z.string(), createdAt: z.iso.datetime() }).strict()),
  })
  .strict();
export type AdminCommunityPost = z.infer<typeof adminCommunityPostSchema>;
export const adminCommunityPageSchema = z
  .object({
    items: z.array(adminCommunityPostSchema),
    page: z.number().int(),
    pageSize: z.number().int(),
    total: z.number().int(),
  })
  .strict();
export type AdminCommunityPage = z.infer<typeof adminCommunityPageSchema>;

/**
 * `POST /admin/community/posts/:id/moderate`. `hidden: false` khi bài đang hiện là bác báo cáo.
 * `wasHidden` là trạng thái admin đang nhìn thấy: lệch với database thì server trả 409, để người bác báo cáo
 * trên màn hình cũ không vô tình cho hiện lại bài mà admin khác vừa ẩn.
 */
export const moderateCommunityPostSchema = z
  .object({
    hidden: z.boolean(),
    wasHidden: z.boolean(),
    reason: z.string().trim().min(3, 'Vui lòng ghi lý do').max(300),
  })
  .strict();
export type ModerateCommunityPostInput = z.infer<typeof moderateCommunityPostSchema>;
