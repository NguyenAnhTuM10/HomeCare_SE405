import type { RepairItem } from '@homecare/shared';
export function validPrice(item: RepairItem, value: string) {
  return (
    /^[0-9]+$/.test(value) &&
    Number(value) > 0 &&
    Number(value) >= item.minimum &&
    Number(value) <= item.maximum
  );
}
