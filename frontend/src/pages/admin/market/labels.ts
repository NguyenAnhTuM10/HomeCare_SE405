/** Nhãn tiếng Việt cho trang quản trị Chợ (docs/specs/market.md mục 3, 6). */
import type {
  ReturnReason,
  ReturnStatus,
  SellerOrderStatus,
  ShipmentEventView,
} from '@homecare/shared';

export const money = (value: number) => `${value.toLocaleString('vi-VN')}đ`;

export const orderLabels: Record<SellerOrderStatus, string> = {
  PENDING_PAYMENT: 'Chờ trả tiền',
  AWAITING_PICKUP: 'Chờ lấy hàng',
  SHIPPING: 'Đang giao',
  DELIVERED: 'Đã giao, chờ xác nhận',
  COMPLETED: 'Hoàn tất',
  CANCELLED: 'Đã hủy',
  RETURNED: 'Đã trả hàng',
};
export const returnLabels: Record<ReturnStatus, string> = {
  OPEN: 'Chờ người bán trả lời',
  REVIEWING: 'Chờ admin phân xử',
  RETURNING: 'Đang gửi hàng về',
  REFUNDING: 'Đang hoàn tiền',
  REFUNDED: 'Đã hoàn tiền',
  REJECTED: 'Đã bác yêu cầu',
};
export const reasonLabels: Record<ReturnReason, string> = {
  WRONG_ITEM: 'Giao sai món',
  COUNTERFEIT: 'Hàng giả',
  DEFECT: 'Hàng lỗi, sai mô tả',
  DAMAGED_IN_TRANSIT: 'Hỏng khi giao',
  CHANGE_OF_MIND: 'Đổi ý',
};
export const shipmentLabels: Record<ShipmentEventView['stage'], string> = {
  PICKED_UP: 'Hãng đã lấy hàng',
  IN_TRANSIT: 'Đang trên đường',
  DELIVERED: 'Đã giao',
  RETURNING: 'Đang chở về',
  RETURNED: 'Đã về người bán',
};
/** Tài khoản trong sổ kép, theo enum OrderAccount ở backend. */
export const accountLabels: Record<string, string> = {
  GATEWAY: 'Tiền tại cổng',
  WALLET: 'Ví người mua',
  ESCROW: 'Tiền sàn giữ',
  CARRIER: 'Phải trả hãng giao',
  SELLER: 'Phải trả người bán',
  PLATFORM: 'Phí sàn',
  FUND: 'Quỹ bảo vệ',
  COMMISSION: 'Hoa hồng',
  REFUND_PAYABLE: 'Phải hoàn khách',
  PLATFORM_EXPENSE: 'Sàn chịu',
  CARRIER_RECEIVABLE: 'Hãng giao đền',
};
