/**
 * Hợp đồng gian hàng đồ mới (docs/specs/market.md mục 3): hồ sơ mở shop, sản phẩm, phân loại, tồn kho, admin duyệt.
 * Chủ shop, trạng thái, điểm đánh giá và số đã bán do server quyết; tồn kho chỉ nhận số cộng hoặc trừ.
 */
import { z } from 'zod';
import { homeCategorySchema } from './market';

export const SHOP_APPLICATION_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export const SHOP_STATUSES = ['ACTIVE', 'SUSPENDED'] as const;
export const SHOP_PRODUCT_STATUSES = ['DRAFT', 'ACTIVE', 'HIDDEN'] as const;
export const shopProductStatusSchema = z.enum(SHOP_PRODUCT_STATUSES);
export type ShopProductStatus = z.infer<typeof shopProductStatusSchema>;

export const SHOP_COMMISSION_MAX = 20;
/** Mức gợi ý trên form đăng sản phẩm; shop vẫn tự quyết. */
export const SHOP_COMMISSION_SUGGESTED = 10;
/** Shop hạ tỷ lệ thì bài và Trưng bày có từ trước còn hưởng mức cũ chừng này ngày. */
export const SHOP_COMMISSION_GRACE_DAYS = 30;
export const SHOP_PRODUCT_PHOTOS_MAX = 8;
export const SHOP_VARIANTS_MAX = 12;
export const SHOP_PRICE_MIN = 1_000;
export const SHOP_PRICE_MAX = 100_000_000;
export const SHOP_STOCK_MAX = 100_000;

const name = z.string().trim().min(3, 'Tên shop tối thiểu 3 ký tự').max(60);
const about = z.string().trim().max(500);
const key = z.string().min(1).max(200);
const iso = z.iso.datetime();

// `POST /shops/photos` (multipart, trường `photo`): dùng cho logo, ảnh bìa và ảnh sản phẩm.
export const shopPhotoUploadSchema = z.object({ photoKey: z.string() }).strict();
export type ShopPhotoUpload = z.infer<typeof shopPhotoUploadSchema>;

export const createShopApplicationSchema = z
  .object({
    name,
    description: about.min(10, 'Giới thiệu tối thiểu 10 ký tự'),
    // Địa chỉ đã lưu của chính người nộp; server chụp lại làm nơi lấy hàng.
    addressId: z.uuid(),
    categories: z.array(homeCategorySchema).min(1, 'Chọn ít nhất một ngành hàng').max(8),
  })
  .strict();
export type CreateShopApplicationInput = z.infer<typeof createShopApplicationSchema>;

export const shopApplicationSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    description: z.string(),
    categories: z.array(homeCategorySchema),
    pickupText: z.string(),
    status: z.enum(SHOP_APPLICATION_STATUSES),
    rejectReason: z.string().nullable(),
    createdAt: iso,
    decidedAt: iso.nullable(),
  })
  .strict();
export type ShopApplication = z.infer<typeof shopApplicationSchema>;

/** Gian hàng như người mua thấy. */
export const shopSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    description: z.string(),
    logoPath: z.string().nullable(),
    coverPath: z.string().nullable(),
    district: z.string(),
    // null khi chưa có đánh giá nào.
    rating: z.number().min(1).max(5).nullable(),
    ratingCount: z.number().int().nonnegative(),
    soldCount: z.number().int().nonnegative(),
    productCount: z.number().int().nonnegative(),
    // Trang cá nhân của chủ shop để theo dõi.
    ownerPublicId: z.uuid(),
    isMine: z.boolean(),
  })
  .strict();
export type Shop = z.infer<typeof shopSchema>;

/** `GET /shops/my`: chưa nộp thì cả hai null. */
export const myShopSchema = z
  .object({
    application: shopApplicationSchema.nullable(),
    shop: shopSchema.extend({ status: z.enum(SHOP_STATUSES) }).nullable(),
  })
  .strict();
export type MyShop = z.infer<typeof myShopSchema>;

export const updateShopSchema = z
  .object({ name, description: about, logoKey: key.nullable(), coverKey: key.nullable() })
  .partial()
  .strict();
export type UpdateShopInput = z.infer<typeof updateShopSchema>;

const price = z.number().int().min(SHOP_PRICE_MIN).max(SHOP_PRICE_MAX);
const stock = z.number().int().min(0).max(SHOP_STOCK_MAX);
const variantLabel = z.string().trim().min(1).max(40);

const productFields = {
  title: z.string().trim().min(5, 'Tên sản phẩm tối thiểu 5 ký tự').max(120),
  category: homeCategorySchema,
  brand: z.string().trim().min(1).max(50),
  model: z.string().trim().max(100).nullable(),
  description: z.string().trim().min(10, 'Mô tả tối thiểu 10 ký tự').max(3000),
  photoKeys: z
    .array(key)
    .min(1, 'Cần ít nhất một ảnh')
    .max(SHOP_PRODUCT_PHOTOS_MAX)
    .refine((keys) => new Set(keys).size === keys.length, 'Khóa ảnh bị trùng'),
  commissionPercent: z.number().int().min(0).max(SHOP_COMMISSION_MAX),
};
export const createShopProductSchema = z
  .object({
    ...productFields,
    variants: z
      .array(z.object({ label: variantLabel, price, stock }).strict())
      .min(1)
      .max(SHOP_VARIANTS_MAX)
      .refine((v) => new Set(v.map((x) => x.label.toLowerCase())).size === v.length, {
        message: 'Tên phân loại bị trùng',
      }),
  })
  .strict();
export type CreateShopProductInput = z.infer<typeof createShopProductSchema>;

export const updateShopProductSchema = z.object(productFields).partial().strict();
export type UpdateShopProductInput = z.infer<typeof updateShopProductSchema>;
export const setShopProductStatusSchema = z
  .object({ status: shopProductStatusSchema.extract(['ACTIVE', 'HIDDEN']) })
  .strict();
export type SetShopProductStatusInput = z.infer<typeof setShopProductStatusSchema>;

export const addShopVariantSchema = z.object({ label: variantLabel, price, stock }).strict();
export type AddShopVariantInput = z.infer<typeof addShopVariantSchema>;
/** `version` là bản chủ shop đang nhìn; lệch thì 409 để không ghi đè lên đơn vừa trừ tồn. */
export const updateShopVariantSchema = z
  .object({
    version: z.number().int().positive(),
    price: price.optional(),
    label: variantLabel.optional(),
  })
  .strict();
export type UpdateShopVariantInput = z.infer<typeof updateShopVariantSchema>;
export const adjustShopStockSchema = z
  .object({
    delta: z
      .number()
      .int()
      .min(-SHOP_STOCK_MAX)
      .max(SHOP_STOCK_MAX)
      .refine((n) => n !== 0, 'Số lượng thay đổi phải khác 0'),
  })
  .strict();
export type AdjustShopStockInput = z.infer<typeof adjustShopStockSchema>;

export const shopVariantSchema = z
  .object({
    id: z.uuid(),
    label: z.string(),
    price: z.number().int(),
    available: z.number().int().nonnegative(),
    version: z.number().int().positive(),
  })
  .strict();
export type ShopVariant = z.infer<typeof shopVariantSchema>;

const productBase = {
  id: z.uuid(),
  title: z.string(),
  category: homeCategorySchema,
  brand: z.string(),
  model: z.string().nullable(),
  description: z.string(),
  photoPaths: z.array(z.string()),
  commissionPercent: z.number().int(),
  soldCount: z.number().int().nonnegative(),
  rating: z.number().nullable(),
  ratingCount: z.number().int().nonnegative(),
  variants: z.array(shopVariantSchema),
};
/** `GET /shop-products/:id` cho người mua. */
export const shopProductSchema = z
  .object({ ...productBase, shop: shopSchema, isMine: z.boolean() })
  .strict();
export type ShopProduct = z.infer<typeof shopProductSchema>;
/** Sản phẩm trong màn quản lý của chủ shop. */
export const myShopProductSchema = z
  .object({
    ...productBase,
    photoKeys: z.array(z.string()),
    status: shopProductStatusSchema,
    createdAt: iso,
  })
  .strict();
export type MyShopProduct = z.infer<typeof myShopProductSchema>;
export const myShopProductListSchema = z.array(myShopProductSchema);

// ---- Admin ----
export const adminShopsQuerySchema = z
  .object({
    view: z.enum(['APPLICATIONS', 'SHOPS']).default('APPLICATIONS'),
    status: z.enum([...SHOP_APPLICATION_STATUSES, ...SHOP_STATUSES]).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();
export type AdminShopsQuery = z.infer<typeof adminShopsQuerySchema>;
export const adminShopRowSchema = z
  .object({
    applicationId: z.uuid().nullable(),
    shopId: z.uuid().nullable(),
    name: z.string(),
    description: z.string(),
    ownerName: z.string(),
    pickupText: z.string(),
    categories: z.array(homeCategorySchema),
    status: z.enum([...SHOP_APPLICATION_STATUSES, ...SHOP_STATUSES]),
    reason: z.string().nullable(),
    productCount: z.number().int().nonnegative(),
    createdAt: iso,
  })
  .strict();
export type AdminShopRow = z.infer<typeof adminShopRowSchema>;
export const adminShopPageSchema = z
  .object({
    items: z.array(adminShopRowSchema),
    page: z.number().int(),
    pageSize: z.number().int(),
    total: z.number().int(),
  })
  .strict();
export type AdminShopPage = z.infer<typeof adminShopPageSchema>;
export const decideShopApplicationSchema = z.discriminatedUnion('approve', [
  z.object({ approve: z.literal(true) }).strict(),
  z
    .object({
      approve: z.literal(false),
      reason: z.string().trim().min(5, 'Vui lòng ghi lý do').max(300),
    })
    .strict(),
]);
export type DecideShopApplicationInput = z.infer<typeof decideShopApplicationSchema>;
export const suspendShopSchema = z
  .object({
    suspended: z.boolean(),
    reason: z.string().trim().min(5, 'Vui lòng ghi lý do').max(300),
  })
  .strict();
export type SuspendShopInput = z.infer<typeof suspendShopSchema>;
