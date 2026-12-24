/** Đếm đơn và tiền hoa hồng (docs/specs/market.md mục 5). */
import { commissionStats } from './affiliate-stats';

describe('commission stats', () => {
  it('hai dòng hàng trong một đơn con chỉ là một đơn', () => {
    const facts = [
      { sellerOrderId: 'a', amount: 100, status: 'AVAILABLE' as const },
      { sellerOrderId: 'a', amount: 50, status: 'AVAILABLE' as const },
      { sellerOrderId: 'b', amount: 30, status: 'PENDING' as const },
    ];
    expect(commissionStats(facts)).toEqual({ orders: 2, earned: 180, paid: 150 });
  });

  it('chưa có đơn thì mọi số bằng 0', () => {
    expect(commissionStats([])).toEqual({ orders: 0, earned: 0, paid: 0 });
  });
});
