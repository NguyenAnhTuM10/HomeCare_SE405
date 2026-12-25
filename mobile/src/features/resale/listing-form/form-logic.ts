/**
 * Luật thuần của form đăng đồ cũ (spec mục 4.1, 6.3): lỗi từng ô, bước chứa lỗi, đổi tháng/năm bảo hành
 * sang ngày và lọc trường đã đổi khi sửa. Không import React hay API để test được bằng jest.
 */
import {
  isInspectedCategory,
  RESALE_DESCRIPTION_MAX,
  RESALE_PHOTOS_MAX,
  RESALE_PHOTOS_MIN,
  type CreateResaleListingInput,
  type ResaleCategory,
  type ResaleCondition,
  type ResaleListing,
  type UpdateResaleListingInput,
} from '@homecare/shared';

/** `null` là người dùng chưa đụng vào ô bảo hành, khi đó giữ nguyên ngày cũ. */
export type WarrantyChoice = { has: boolean; month?: number; year?: number };

/** market.md mục 1: nhóm người bán tự khai cần tên, tình trạng và ít nhất 3 ảnh. */
export const SELF_DECLARED_PHOTOS_MIN = 3;
export const conditionLabels: Record<ResaleCondition, string> = {
  LIKE_NEW: 'Như mới',
  GOOD: 'Còn tốt',
  WORN: 'Đã cũ',
};

export type FormValues = {
  category?: ResaleCategory;
  // Chỉ dùng cho nhóm tự khai.
  title?: string;
  condition?: ResaleCondition;
  brand: string;
  model: string;
  year: string;
  // Ngày bảo hành có sẵn (từ tin đang sửa hoặc thiết bị đã lưu), dạng YYYY-MM-DD hoặc rỗng.
  warrantyBase: string;
  warrantyChoice: WarrantyChoice | null;
  hasInvoice: boolean;
  description: string;
};

export const emptyValues: FormValues = {
  brand: '',
  model: '',
  year: '',
  warrantyBase: '',
  warrantyChoice: null,
  hasInvoice: false,
  description: '',
};

export type FormField =
  | 'photos'
  | 'category'
  | 'title'
  | 'condition'
  | 'brand'
  | 'model'
  | 'year'
  | 'warranty'
  | 'description';
export type FormErrors = Partial<Record<FormField, string>>;

// Bước 0: ảnh, bước 1: thông tin, bước 2: xem lại.
export const fieldStep: Record<FormField, number> = {
  photos: 0,
  category: 1,
  title: 1,
  condition: 1,
  brand: 1,
  model: 1,
  year: 1,
  warranty: 1,
  description: 1,
};

/** Khối chứa ô, để cuộn tới lỗi đầu tiên. */
export const fieldPanel: Record<FormField, string> = {
  photos: 'photos',
  category: 'machine',
  title: 'machine',
  condition: 'machine',
  brand: 'machine',
  model: 'machine',
  year: 'papers',
  warranty: 'papers',
  description: 'description',
};

export function todayInVietnam(now = Date.now()) {
  return new Date(now + 7 * 3_600_000).toISOString().slice(0, 10);
}

export function initialWarranty(base: string, today = todayInVietnam()): WarrantyChoice {
  if (!base) return { has: false };
  const [year, month] = base.split('-').map(Number);
  return { has: base >= today, month, year };
}

// API nhận YYYY-MM-DD: người dùng chỉ chọn tháng, năm nên lấy ngày cuối tháng. Trùng tháng cũ thì giữ
// nguyên ngày cũ để mở ra sửa không làm lệch ngày (và không làm mất nhãn "KTV đã đối chiếu").
export function warrantyDate(base: string, choice: WarrantyChoice | null): string {
  if (!choice) return base;
  const { has, month, year } = choice;
  if (!has || !month || !year) return '';
  const prefix = `${year}-${String(month).padStart(2, '0')}`;
  if (base.startsWith(prefix)) return base;
  return `${prefix}-${new Date(Date.UTC(year, month, 0)).getUTCDate()}`;
}

export function formErrors(
  values: FormValues,
  photoCount: number,
  today = todayInVietnam(),
): FormErrors {
  const errors: FormErrors = {};
  if (photoCount < RESALE_PHOTOS_MIN) errors.photos = 'Cần ít nhất 1 ảnh';
  if (photoCount > RESALE_PHOTOS_MAX) errors.photos = `Tối đa ${RESALE_PHOTOS_MAX} ảnh`;
  if (!values.category) errors.category = 'Chọn loại máy';
  if (values.category && !isInspectedCategory(values.category)) {
    if (!values.title?.trim()) errors.title = 'Đặt tên món đồ, ví dụ Sofa nỉ 2 chỗ';
    if (!values.condition) errors.condition = 'Chọn tình trạng';
    if (photoCount < SELF_DECLARED_PHOTOS_MIN)
      errors.photos = `Cần ít nhất ${SELF_DECLARED_PHOTOS_MIN} ảnh thật của món đồ`;
  } else {
    if (!values.brand.trim()) errors.brand = 'Chọn hoặc gõ tên hãng';
    if (!values.model.trim()) errors.model = 'Nhập model in trên tem máy';
  }
  const year = values.year.trim();
  if (year && (!/^\d{4}$/.test(year) || Number(year) < 1900 || Number(year) > 2100))
    errors.year = 'Năm mua gồm 4 chữ số, ví dụ 2021';
  const choice = values.warrantyChoice;
  const date = warrantyDate(values.warrantyBase, choice);
  if (choice?.has && !date) errors.warranty = 'Chọn đủ tháng và năm hết bảo hành';
  else if (choice?.has && date < today && date !== values.warrantyBase)
    errors.warranty = 'Tháng này đã qua. Nếu máy hết bảo hành, hãy chọn "Hết".';
  if (values.description.trim().length > RESALE_DESCRIPTION_MAX)
    errors.description = `Mô tả tối đa ${RESALE_DESCRIPTION_MAX} ký tự`;
  return errors;
}

export function firstErrorStep(errors: FormErrors): number | null {
  const steps = (Object.keys(errors) as FormField[]).map((field) => fieldStep[field]);
  return steps.length ? Math.min(...steps) : null;
}

export function toFields(values: FormValues) {
  const self = !!values.category && !isInspectedCategory(values.category);
  return {
    category: values.category,
    // Nhóm tự khai không bắt buộc hãng, model: để trống thì không gửi.
    brand: self && !values.brand.trim() ? undefined : values.brand,
    model: self && !values.model.trim() ? undefined : values.model,
    purchaseYear: values.year.trim() ? Number(values.year.trim()) : undefined,
    warrantyUntil: warrantyDate(values.warrantyBase, values.warrantyChoice) || undefined,
    hasInvoice: values.hasInvoice,
    description: values.description.trim() || undefined,
    ...(self ? { title: values.title?.trim(), condition: values.condition } : {}),
  };
}

/** Hai trường của tin tự khai mà server trả kèm. */
export const declaredOf = (listing: object) =>
  listing as { title?: string | null; condition?: ResaleCondition | null };

// Khi sửa chỉ gửi trường thực sự đổi: gửi thừa có thể làm mất phiếu kiểm định (spec mục 5).
export function listingChange(
  listing: ResaleListing,
  valid: CreateResaleListingInput,
): UpdateResaleListingInput {
  const change: UpdateResaleListingInput & { title?: string; condition?: ResaleCondition } = {};
  const next = declaredOf(valid);
  const old = declaredOf(listing);
  if (next.title && next.title !== old.title) change.title = next.title;
  if (next.condition && next.condition !== old.condition) change.condition = next.condition;
  if (valid.category !== listing.category) change.category = valid.category;
  if (valid.brand !== undefined && valid.brand !== listing.brand) change.brand = valid.brand;
  if (valid.model !== undefined && valid.model !== listing.model) change.model = valid.model;
  if ((valid.purchaseYear ?? null) !== listing.purchaseYear)
    change.purchaseYear = valid.purchaseYear ?? null;
  if ((valid.warrantyUntil ?? null) !== listing.warrantyUntil)
    change.warrantyUntil = valid.warrantyUntil ?? null;
  if (valid.hasInvoice !== listing.hasInvoice) change.hasInvoice = valid.hasInvoice;
  if ((valid.description || null) !== listing.description)
    change.description = valid.description || null;
  if (JSON.stringify(valid.photoKeys) !== JSON.stringify(listing.photoKeys))
    change.photoKeys = valid.photoKeys;
  return change;
}
