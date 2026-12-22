/**
 * Dòng "Đã sửa trước khi đăng" trong phiếu kiểm định của người bán và người mua (spec mục 6.2, 11).
 * Chỉ có hạng mục và ngày. Không nhận số tiền để không thể lộ giá sửa cho người mua.
 */
export type Repaired = { items: string[]; at: string; passed?: boolean };

// `passed === false` chỉ có ở màn người bán: ghi "Đã sửa nhưng chưa đạt, tiền sửa không tính vào hóa đơn".
export function RepairedNote({ repaired }: { repaired: Repaired | null }) {
  return null;
}
