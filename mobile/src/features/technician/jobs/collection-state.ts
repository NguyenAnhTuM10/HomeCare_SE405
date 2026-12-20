/**
 * Ánh xạ trạng thái thu tiền từ API sang nội dung và thao tác của thẻ HC-105.
 * Chi tiết công việc của KTV dùng cùng số tiền server trả theo ADR-0009.
 */
import type { TechnicianCollection } from '@homecare/shared';

const currency = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
const vietnamTime = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Asia/Ho_Chi_Minh',
});

export function shouldPollCollection(collection: TechnicianCollection | null) {
  return collection?.state !== 'PAID' && collection?.state !== 'DEBT_REPORTED';
}

type CollectionView = {
  title: string;
  detail?: string;
  action?: 'cash' | 'earnings';
};

export function collectionView(collection: TechnicianCollection): CollectionView | null {
  // PAY-6 và mục 10: chỉ READY cho báo thu. Giao dịch đang chờ hoặc bị khiếu nại giữ nguyên.
  const expiresAt = collection.expiresAt && vietnamTime.format(new Date(collection.expiresAt));
  const paidAt = collection.paidAt && vietnamTime.format(new Date(collection.paidAt));
  switch (collection.state) {
    case 'NOT_READY':
      return null;
    case 'READY':
      return {
        title: 'Khách cần trả',
        detail: 'Khách cũng có thể thanh toán qua ứng dụng.',
        action: 'cash',
      };
    case 'GATEWAY_PENDING':
      return {
        title: 'Khách đang thanh toán qua app',
        detail: expiresAt ? 'Hạn thanh toán: ' + expiresAt : undefined,
      };
    case 'CASH_PENDING':
      return {
        title: 'Chờ khách xác nhận',
        detail: expiresAt ? 'Tự xác nhận lúc ' + expiresAt : undefined,
      };
    case 'CASH_DISPUTED':
      return { title: 'Khách báo chưa trả tiền. HomeCare đang xử lý khiếu nại.' };
    case 'CASH_UNPAID':
      // PAY-6: sau kết luận, khách trả qua app để tránh thu lại tiền mặt cho cùng một lịch.
      return {
        title: 'Khách chưa trả tiền',
        detail:
          'Khách sẽ thanh toán qua app. Bạn có thể báo nợ sau 24 giờ kể từ lúc xong việc trong mục Thu nhập.',
      };
    case 'DEBT_REPORTED':
      return { title: 'Đã báo chưa thu được tiền' };
    case 'PAID':
      return { title: 'Đã thanh toán', detail: paidAt || undefined, action: 'earnings' };
  }
}

// ADR-0009 mục 4: dùng T từ booking cho cả hiển thị và xác nhận số tiền.
export function collectionAmount(collection: TechnicianCollection) {
  return currency.format(collection.total);
}
