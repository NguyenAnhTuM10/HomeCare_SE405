// Luật thuần của form sản phẩm: đổi chữ người dùng gõ thành body và câu báo lỗi từng ô. Test được bằng jest.
import {
  createShopProductSchema,
  PLATFORM_FEE_PERCENT,
  SHOP_COMMISSION_GRACE_DAYS,
  SHOP_COMMISSION_MAX,
  SHOP_PRICE_MAX,
  SHOP_PRICE_MIN,
  SHOP_STOCK_MAX,
  updateShopProductSchema,
  type HomeCategory,
} from '@homecare/shared';

export interface VariantDraft {
  label: string;
  price: string;
  stock: string;
}

export interface ProductDraft {
  title: string;
  category?: HomeCategory;
  brand: string;
  model: string;
  description: string;
  commissionPercent: number;
  variants: VariantDraft[];
}

export const emptyDraft: ProductDraft = {
  title: '',
  brand: '',
  model: '',
  description: '',
  commissionPercent: 0,
  variants: [{ label: 'Tiêu chuẩn', price: '', stock: '' }],
};

export type ProductErrors = Partial<
  Record<'photos' | 'title' | 'category' | 'brand' | 'model' | 'description' | 'variants', string>
>;

const whole = (v: string) => (/^\d{1,9}$/.test(v.trim()) ? Number(v.trim()) : NaN);

export const clampPercent = (n: number) => Math.min(SHOP_COMMISSION_MAX, Math.max(0, n));

/** Bán một món qua người giới thiệu thì tiền hàng chia ra sao; làm tròn xuống như server (spec mục 5, 6). */
export function sellerShare(price: number, commissionPercent: number) {
  const fee = Math.floor((price * PLATFORM_FEE_PERCENT) / 100);
  const reward = Math.floor((price * commissionPercent) / 100);
  return { fee, reward, left: price - fee - reward };
}

/** Nhắc trước khi lưu mức thấp hơn: nội dung đã gắn món còn hưởng mức cũ. `null` khi không hạ. */
export const cutNotice = (saved: number | undefined, next: number) =>
  saved !== undefined && next < saved
    ? `Bài và Trưng bày đang có món này vẫn hưởng ${saved}% thêm ${SHOP_COMMISSION_GRACE_DAYS} ngày. Nội dung đăng sau đó theo mức mới.`
    : null;

/** Câu lỗi cho một phân loại; rỗng là hợp lệ. */
export function variantError({ label, price, stock }: VariantDraft) {
  if (!label.trim()) return 'Đặt tên cho phân loại, ví dụ Màu trắng';
  const p = whole(price);
  if (!(p >= SHOP_PRICE_MIN && p <= SHOP_PRICE_MAX))
    return `Giá từ ${SHOP_PRICE_MIN.toLocaleString('vi-VN')}đ tới ${SHOP_PRICE_MAX.toLocaleString('vi-VN')}đ`;
  const s = whole(stock);
  if (!(s >= 0 && s <= SHOP_STOCK_MAX)) return 'Số tồn là số nguyên, từ 0';
  return '';
}

const messages: Record<string, string> = {
  title: 'Tên sản phẩm từ 5 tới 120 ký tự',
  category: 'Chọn nhóm hàng',
  brand: 'Nhập hãng',
  model: 'Model tối đa 100 ký tự',
  description: 'Mô tả từ 10 tới 3000 ký tự',
  photos: 'Cần từ 1 tới 8 ảnh',
};

function fields(draft: ProductDraft) {
  return {
    title: draft.title,
    category: draft.category,
    brand: draft.brand,
    model: draft.model.trim() || null,
    description: draft.description,
    commissionPercent: draft.commissionPercent,
  };
}

/** `editing` thì phân loại sửa riêng nên không kiểm và không gửi. */
export function checkProduct(
  draft: ProductDraft,
  photoCount: number,
  editing: boolean,
): { errors: ProductErrors } {
  // Ảnh chưa tải lên nên đưa khóa giữ chỗ để schema đếm số ảnh.
  const photoKeys = Array.from({ length: photoCount }, (_, i) => `pending-${i}`);
  const body = editing
    ? { ...fields(draft), photoKeys }
    : {
        ...fields(draft),
        photoKeys,
        variants: draft.variants.map((v) => ({
          label: v.label,
          price: whole(v.price),
          stock: whole(v.stock),
        })),
      };
  const parsed = (editing ? updateShopProductSchema : createShopProductSchema).safeParse(body);
  const errors: ProductErrors = {};
  if (photoCount < 1) errors.photos = messages.photos;
  if (!editing) {
    const bad = draft.variants.map(variantError).find(Boolean);
    const labels = draft.variants.map((v) => v.label.trim().toLowerCase());
    if (bad) errors.variants = bad;
    else if (new Set(labels).size !== labels.length) errors.variants = 'Tên phân loại bị trùng';
  }
  if (!draft.category) errors.category = messages.category;
  for (const issue of parsed.success ? [] : parsed.error.issues) {
    const key = issue.path[0] === 'photoKeys' ? 'photos' : String(issue.path[0]);
    if (key in messages) errors[key as keyof ProductErrors] = messages[key];
  }
  return { errors };
}

export function productBody(draft: ProductDraft, photoKeys: string[]) {
  return { ...fields(draft), category: draft.category!, photoKeys };
}

export const variantInput = (v: VariantDraft) => ({
  label: v.label.trim(),
  price: whole(v.price),
  stock: whole(v.stock),
});
