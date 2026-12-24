/**
 * Luật thuần của form đăng đồ cũ (spec mục 4.1, 6.3): lỗi từng ô, bước chứa lỗi, đổi tháng/năm bảo hành
 * sang ngày và lọc trường đã đổi khi sửa. Không import React hay API để test được bằng jest.
 */
import {
  RESALE_DESCRIPTION_MAX,
  RESALE_PHOTOS_MAX,
  RESALE_PHOTOS_MIN,
  type CreateResaleListingInput,
  type ResaleCategory,
  type ResaleListing,
  type UpdateResaleListingInput,
} from '@homecare/shared';

/** `null` là người dùng chưa đụng vào ô bảo hành, khi đó giữ nguyên ngày cũ. */
export type WarrantyChoice = { has: boolean; month?: number; year?: number };

export type FormValues = {
  category?: ResaleCategory;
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
  'photos' | 'category' | 'brand' | 'model' | 'year' | 'warranty' | 'description';
export type FormErrors = Partial<Record<FormField, string>>;

// Bước 0: ảnh, bước 1: thông tin, bước 2: xem lại.
export const fieldStep: Record<FormField, number> = {
  photos: 0,
  category: 1,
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
  if (!values.brand.trim()) errors.brand = 'Chọn hoặc gõ tên hãng';
  if (!values.model.trim()) errors.model = 'Nhập model in trên tem máy';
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
  return {
    category: values.category,
    brand: values.brand,
    model: values.model,
    purchaseYear: values.year.trim() ? Number(values.year.trim()) : undefined,
    warrantyUntil: warrantyDate(values.warrantyBase, values.warrantyChoice) || undefined,
    hasInvoice: values.hasInvoice,
    description: values.description.trim() || undefined,
  };
}

// Khi sửa chỉ gửi trường thực sự đổi: gửi thừa có thể làm mất phiếu kiểm định (spec mục 5).
export function listingChange(
  listing: ResaleListing,
  valid: CreateResaleListingInput,
): UpdateResaleListingInput {
  const change: UpdateResaleListingInput = {};
  if (valid.category !== listing.category) change.category = valid.category;
  if (valid.brand !== listing.brand) change.brand = valid.brand;
  if (valid.model !== listing.model) change.model = valid.model;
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
