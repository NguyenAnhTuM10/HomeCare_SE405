// Domain: phí theo mục 6, tính bằng đồng.
import {
  PLATFORM_FEE_PERCENT,
  type HomeCategory,
  type OrderChannel,
  type OrderLineView,
} from '@homecare/shared';
const rates: Record<HomeCategory, number> = {
  WASHER: 120000,
  FRIDGE: 140000,
  AIRCON: 100000,
  FURNITURE: 120000,
  KITCHEN: 50000,
  SMALL_ELECTRIC: 50000,
  CLEANING: 25000,
  DECOR: 25000,
};
// Món cồng kềnh tính riêng, các món nhỏ cùng kiện lấy mức cao nhất.
export function fees(
  channel: OrderChannel,
  items: (OrderLineView & { district: string })[],
  district: string,
) {
  let bulky = 0,
    small = 0,
    subtotal = 0;
  for (const i of items) {
    subtotal += i.unitPrice * i.qty;
    const fee = rates[i.category];
    if (fee >= 100000) bulky += i.qty * (fee + (i.district === district ? 0 : 50000));
    else small = Math.max(small, fee);
  }
  const shipping = bulky + small,
    protection =
      channel === 'SHOP' ? 0 : Math.min(100000, Math.max(3000, Math.floor((subtotal * 2) / 100)));
  return {
    subtotal,
    shipping,
    protection,
    total: subtotal + shipping + protection,
    platformFee: Math.floor((subtotal * PLATFORM_FEE_PERCENT) / 100),
  };
}
