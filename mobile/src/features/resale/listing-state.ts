/**
 * Luật hiển thị cho danh sách, biểu mẫu và chi tiết tin của người bán.
 * Các màn dùng dữ liệu API để chọn thao tác và nhãn theo spec mục 5, 6.3–6.4.
 */
import {
  HOME_CATEGORY_LABELS,
  isInspectedCategory,
  publishResaleListingSchema,
  type InspectionGrade,
  type ResaleListing,
  type ResaleOption,
  type UpdateResaleListingInput,
} from '@homecare/shared';

type Action = 'inspect' | 'edit' | 'publish' | 'hide';

const statusLabels = {
  DRAFT: 'Chưa kiểm định',
  INSPECTING: 'Đang kiểm định',
  READY: 'Đạt, chưa đăng',
  BLOCKED: 'Không đạt',
  PUBLISHED: 'Đang đăng',
  HIDDEN: 'Đã ẩn',
};

export const categoryLabels = HOME_CATEGORY_LABELS;

export function listingStatusLabel(
  listing: Pick<ResaleListing, 'status' | 'hiddenReason' | 'suspended' | 'inspection'> &
    Partial<Pick<ResaleListing, 'category'>>,
  now = Date.now(),
) {
  // Mục 5: admin treo ở trạng thái nào cũng phải thấy, vì tin không đăng lên được.
  if (listing.suspended) return 'Tạm treo';
  // Mục 5, 6.1: tin đang đăng nhưng người mua không thấy được nữa thì phải nói thật với người bán.
  if (listing.status === 'PUBLISHED' && listing.inspection?.underDispute) return 'Tạm treo';
  if (listing.status === 'PUBLISHED' && isReportExpired(listing.inspection, now))
    return 'Phiếu hết hạn';
  if (listing.status === 'HIDDEN' && listing.hiddenReason === 'SOLD') return 'Đã bán';
  // Nhóm tự khai không có kiểm định nên bản nháp chỉ là chưa đăng.
  if (listing.status === 'DRAFT' && selfDeclared(listing)) return 'Chưa đăng';
  return statusLabels[listing.status];
}

function isReportExpired(inspection: ResaleListing['inspection'], now: number) {
  return !!inspection?.expiresAt && Date.parse(inspection.expiresAt) <= now;
}

/** market.md mục 1: ngoài máy giặt, tủ lạnh, máy lạnh thì người bán tự khai, không kiểm định. */
export function selfDeclared({ category }: Partial<Pick<ResaleListing, 'category'>>) {
  return !!category && !isInspectedCategory(category);
}

// Mục 6.2: chỉ hai kết luận này được đăng; server vẫn là nơi quyết định cuối cùng.
export function canPublishGrade(grade: InspectionGrade | null | undefined) {
  return grade === 'GOOD' || grade === 'FAIR';
}

// Mục 5: chỉ mời đăng khi phiếu đạt còn hạn; kiểm định lại vẫn mở cho các tin chưa đăng.
export function listingActions(
  {
    status,
    suspended,
    inspection,
    category,
  }: Pick<ResaleListing, 'status' | 'suspended' | 'inspection'> &
    Partial<Pick<ResaleListing, 'category'>>,
  now = Date.now(),
): Action[] {
  if (status === 'INSPECTING') return [];
  if (status === 'PUBLISHED') return ['hide', 'edit'];
  if (selfDeclared({ category })) return suspended ? ['edit'] : ['publish', 'edit'];

  const actions: Action[] = ['inspect', 'edit'];
  if (
    (status === 'READY' || status === 'HIDDEN') &&
    canPublishGrade(inspection?.grade) &&
    inspection?.expiresAt &&
    !isReportExpired(inspection, now) &&
    !inspection.underDispute &&
    !suspended
  ) {
    actions.unshift('publish');
  }
  return actions;
}

// Mục 5: máy chủ vô hiệu phiếu khi đổi nhận dạng máy. Gói cập nhật chỉ chứa trường đã sửa.
export function requiresReinspection(
  listing: Pick<ResaleListing, 'inspection'>,
  change: UpdateResaleListingInput,
) {
  return (
    !!listing.inspection?.grade &&
    (change.category !== undefined ||
      change.brand !== undefined ||
      change.model !== undefined ||
      change.photoKeys !== undefined)
  );
}

export function paperLabel(verified: boolean) {
  return verified ? 'KTV đã đối chiếu' : 'Người bán cung cấp';
}

export function resaleAmount(value: number) {
  return value.toLocaleString('vi-VN') + 'đ';
}

// Mục 6.4: phí trên màn là phí từ cấu hình và phí đăng tin chỉ thu sau kết luận đạt.
export function inspectionFees(option: ResaleOption) {
  return [
    'Phí kiểm định ' + resaleAmount(option.inspectionFee),
    'Phí dịch vụ ' + resaleAmount(option.platformFee),
    'Phí đăng tin ' + resaleAmount(option.listingFee) + ', chỉ thu khi máy đạt',
  ];
}

// Mục 6.4: người bán trả một lần sau khi KTV kiểm xong; tổng tùy máy có đạt hay không.
export function inspectionTotals({ inspectionFee, platformFee, listingFee }: ResaleOption) {
  const failed = inspectionFee + platformFee;
  return { passed: resaleAmount(failed + listingFee), failed: resaleAmount(failed) };
}

/**
 * Lối vào kiểm định ở trang Bán hàng: nói luôn việc tiếp theo, vì nằm trong form đăng tin thì người bán không tìm thấy.
 * Máy đang kiểm thì xem tiến độ; có hồ sơ chờ thì mở thẳng bước chọn giờ; chưa có gì thì tạo hồ sơ máy.
 */
export function inspectionEntry(
  listings:
    | Pick<ResaleListing, 'id' | 'status' | 'suspended' | 'brand' | 'model' | 'category'>[]
    | undefined,
): { title: string; line: string; listingId?: string; inspect?: boolean } {
  const machines = (listings ?? []).filter((l) => !selfDeclared(l) && !l.suspended);
  const running = machines.find((l) => l.status === 'INSPECTING');
  if (running)
    return {
      title: 'Đang kiểm định',
      line: `${running.brand} ${running.model} · xem lịch và phiếu`,
      listingId: running.id,
    };
  const draft = machines.find((l) => l.status === 'DRAFT');
  if (draft)
    return {
      title: 'Đặt thợ kiểm định',
      line: `${draft.brand} ${draft.model} đang chờ, chọn giờ là thợ tới`,
      listingId: draft.id,
      inspect: true,
    };
  return {
    title: 'Đặt thợ kiểm định',
    line: 'Máy giặt, tủ lạnh, máy lạnh cũ: đạt thì mới được đăng bán',
  };
}

export const progressStages = ['Hồ sơ', 'Kiểm định', 'Đặt giá', 'Đang bán'];

// Chặng hiện tại của tin trên thanh 4 chặng (vị trí trong `progressStages`).
export function progressStage(
  {
    status,
    hiddenReason,
    inspection,
  }: Pick<ResaleListing, 'status' | 'hiddenReason' | 'inspection'>,
  now = Date.now(),
) {
  if (status === 'HIDDEN' && hiddenReason === 'SOLD') return 3;
  const passed = canPublishGrade(inspection?.grade) && !isReportExpired(inspection, now);
  if (status === 'PUBLISHED') return passed ? 3 : 1;
  return (status === 'READY' || status === 'HIDDEN') && passed ? 2 : 1;
}

// Ngày bảo hành từ API dạng YYYY-MM-DD; đổi chuỗi trực tiếp để không lệch ngày theo múi giờ.
export function dayLabel(date: string) {
  return date.split('-').reverse().join('/');
}

// Mục 4.1: số công khai và xác nhận là điều kiện của màn; API chỉ nhận giá người bán đặt.
export function publishInput(price: string, phone: string | null, confirmed: boolean) {
  if (!phone?.trim() || !confirmed || !/^\d+$/.test(price.trim())) return null;
  const result = publishResaleListingSchema.safeParse({ askingPrice: Number(price) });
  return result.success ? result.data : null;
}
