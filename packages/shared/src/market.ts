/**
 * Hợp đồng Chợ nhà cửa (docs/specs/market.md mục 2): thẻ món đồ dùng chung cho chợ, bài viết, trưng bày, giỏ và đơn.
 * App chỉ gửi `ItemRef`; tên, giá, ảnh, nhãn và tình trạng luôn do server dựng lại lúc đọc.
 */
import { z } from 'zod';

export const HOME_CATEGORIES = [
  'WASHER',
  'FRIDGE',
  'AIRCON',
  'FURNITURE',
  'KITCHEN',
  'SMALL_ELECTRIC',
  'CLEANING',
  'DECOR',
] as const;
export const homeCategorySchema = z.enum(HOME_CATEGORIES);
export type HomeCategory = z.infer<typeof homeCategorySchema>;

/** Đồ cũ thuộc nhóm này phải có phiếu kiểm định mới được bán; nhóm khác người bán tự khai. */
export const INSPECTED_CATEGORIES = ['WASHER', 'FRIDGE', 'AIRCON'] as const;
export type InspectedCategory = (typeof INSPECTED_CATEGORIES)[number];
export const isInspectedCategory = (c: HomeCategory): c is InspectedCategory =>
  (INSPECTED_CATEGORIES as readonly string[]).includes(c);

export const HOME_CATEGORY_LABELS: Record<HomeCategory, string> = {
  WASHER: 'Máy giặt',
  FRIDGE: 'Tủ lạnh',
  AIRCON: 'Máy lạnh',
  FURNITURE: 'Nội thất',
  KITCHEN: 'Đồ bếp',
  SMALL_ELECTRIC: 'Đồ điện nhỏ',
  CLEANING: 'Vệ sinh',
  DECOR: 'Trang trí',
};

/** PRODUCT là sản phẩm mới của shop, LISTING là tin đồ cũ. */
export const itemRefSchema = z
  .object({ kind: z.enum(['PRODUCT', 'LISTING']), id: z.uuid() })
  .strict();
export type ItemRef = z.infer<typeof itemRefSchema>;
export const itemRefKey = (ref: ItemRef): string => `${ref.kind}:${ref.id}`;

export const ITEM_AVAILABILITY = ['AVAILABLE', 'HELD', 'SOLD', 'UNAVAILABLE'] as const;
export const itemAvailabilitySchema = z.enum(ITEM_AVAILABILITY);
export type ItemAvailability = z.infer<typeof itemAvailabilitySchema>;

export const ITEM_BADGES = ['NEW', 'INSPECTED', 'SELF_DECLARED'] as const;
export const itemBadgeSchema = z.enum(ITEM_BADGES);
export type ItemBadge = z.infer<typeof itemBadgeSchema>;

const money = z.number().int().nonnegative();

/** Người bán như người xem thấy: shop thì có `shopId`, cá nhân thì có `publicId` của trang cá nhân. */
export const itemSellerSchema = z
  .object({
    name: z.string(),
    shopId: z.uuid().nullable(),
    publicId: z.uuid().nullable(),
  })
  .strict();
export type ItemSeller = z.infer<typeof itemSellerSchema>;

export const marketItemCardSchema = z
  .object({
    ref: itemRefSchema,
    availability: itemAvailabilitySchema,
    // Các trường dưới đây là null khi `UNAVAILABLE`: món bị ẩn hoặc treo không được lộ thông tin.
    title: z.string().nullable(),
    category: homeCategorySchema.nullable(),
    price: money.nullable(),
    // Sản phẩm nhiều phân loại khác giá: `price` là giá thấp nhất, `priceMax` là giá cao nhất.
    priceMax: money.nullable(),
    // Đường dẫn đọc ảnh, đã gồm tiền tố API module; app nối với địa chỉ server.
    photoPath: z.string().nullable(),
    badge: itemBadgeSchema.nullable(),
    seller: itemSellerSchema.nullable(),
    district: z.string().nullable(),
    // Phần trăm người giới thiệu nhận; 0 là không cho giới thiệu.
    commissionPercent: z.number().int().min(0).max(20).nullable(),
    soldCount: z.number().int().nonnegative(),
    // Món của chính người đang xem: không mua, không thêm vào Trưng bày được.
    isMine: z.boolean(),
  })
  .strict();
export type MarketItemCard = z.infer<typeof marketItemCardSchema>;

export const MARKET_SORTS = ['NEWEST', 'PRICE_ASC', 'PRICE_DESC', 'COMMISSION_DESC'] as const;
export const marketQuerySchema = z
  .object({
    condition: z.enum(['ALL', 'NEW', 'USED']).default('ALL'),
    category: homeCategorySchema.optional(),
    q: z.string().trim().min(1).max(80).optional(),
    minPrice: z.coerce.number().int().min(0).optional(),
    maxPrice: z.coerce.number().int().min(0).optional(),
    district: z.string().trim().min(1).max(100).optional(),
    // publicId của trang cá nhân: chỉ món của người này, dùng ở mục Đang bán.
    seller: z.uuid().optional(),
    // Chỉ món cho phép giới thiệu, dùng ở màn chọn món để đăng bài hoặc đưa vào Trưng bày.
    affiliateOnly: z.stringbool().optional(),
    sort: z.enum(MARKET_SORTS).default('NEWEST'),
    cursor: z.string().min(1).max(300).optional(),
    limit: z.coerce.number().int().min(1).max(40).default(20),
  })
  .strict();
export type MarketQuery = z.infer<typeof marketQuerySchema>;
export const marketPageSchema = z
  .object({ items: z.array(marketItemCardSchema), nextCursor: z.string().nullable() })
  .strict();
export type MarketPage = z.infer<typeof marketPageSchema>;

/**
 * `GET /market/for-you` (docs/specs/market.md mục 8): món xếp theo từng người. Lý do đi kèm để người xem hiểu vì sao
 * thấy món đó: quan tâm loại hàng, theo dõi người bán, ở gần, nhiều người mua, hoặc mới đăng.
 */
export const FOR_YOU_REASONS = [
  'SIMILAR',
  'INTEREST',
  'FOLLOWING',
  'NEARBY',
  'POPULAR',
  'NEW',
] as const;
export const forYouReasonSchema = z.enum(FOR_YOU_REASONS);
export type ForYouReason = z.infer<typeof forYouReasonSchema>;
export const forYouQuerySchema = marketQuerySchema
  .pick({ condition: true, category: true, cursor: true, limit: true })
  .strict();
export type ForYouQuery = z.infer<typeof forYouQuerySchema>;
export const forYouPageSchema = z
  .object({
    items: z.array(
      z
        .object({
          card: marketItemCardSchema,
          reason: forYouReasonSchema,
          // Tên món đã xem mà món này giống, chỉ có khi `reason` là SIMILAR.
          about: z.string().nullable(),
        })
        .strict(),
    ),
    nextCursor: z.string().nullable(),
  })
  .strict();
export type ForYouPage = z.infer<typeof forYouPageSchema>;

/** `GET /market/items/:kind/:id/related`: món cùng loại để xem tiếp, giống nhất đứng trước. */
export const marketRelatedSchema = z
  .object({ items: z.array(marketItemCardSchema).max(10) })
  .strict();
export type MarketRelated = z.infer<typeof marketRelatedSchema>;

/** `GET /market/alternatives/:kind/:id`: món cùng loại, hãng, model ở phía bên kia (mục 2.4). */
export const marketAlternativesSchema = z
  .object({
    buyNew: marketItemCardSchema.nullable(),
    buyUsed: marketItemCardSchema.nullable(),
    similar: z.array(marketItemCardSchema).max(10),
  })
  .strict();
export type MarketAlternatives = z.infer<typeof marketAlternativesSchema>;
