import type { RepairItem } from '@homecare/shared';
export function validPrice(item: RepairItem, value: string) {
  return (
    /^[0-9]+$/.test(value) &&
    Number(value) > 0 &&
    Number(value) >= item.minimum &&
    Number(value) <= item.maximum
  );
}

/** Những phần báo giá còn thiếu, để thợ biết vì sao chưa gửi được cho khách duyệt. */
export function missingQuoteParts(
  selected: RepairItem[],
  prices: Record<string, string>,
  note: string,
  photo: string,
) {
  return [
    !selected.length && 'hạng mục sửa chữa',
    selected.some((item) => !validPrice(item, prices[item.code])) && 'giá đúng khung',
    !note.trim() && 'ghi chú',
    !photo && 'ảnh tình trạng',
  ].filter((part): part is string => !!part);
}
