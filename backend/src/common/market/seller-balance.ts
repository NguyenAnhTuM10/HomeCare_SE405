/**
 * Cổng số dư người bán (docs/specs/market.md, "Quy ước tính và quyền"): số dư âm thì không đăng thêm món mới.
 * `orders` cài đặt, `shop` và `resale` hỏi qua token này vì `orders` đã phụ thuộc vào hai module đó.
 */
import { AppException } from '../http/app.exception';

export const SELLER_BALANCE = Symbol('SELLER_BALANCE');
export interface SellerBalance {
  balanceOf(sellerId: string): Promise<number>;
}

/** Bỏ qua khi module đơn hàng không được nạp (worker, test riêng từng module). */
export async function assertNotInDebt(sellerId: string, balance?: SellerBalance): Promise<void> {
  if (balance && (await balance.balanceOf(sellerId)) < 0)
    throw AppException.conflict(
      'SELLER_IN_DEBT',
      'Số dư bán hàng đang âm vì phí trả hàng. Bán thêm món đang có để bù trước khi đăng món mới.',
    );
}
