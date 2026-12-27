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
  // Chưa làm xong thì chưa có gì để thu; thẻ tự đọc lại mỗi khi công việc đổi bước.
  return !['PAID', 'DEBT_REPORTED', 'NOT_READY'].includes(collection?.state ?? '');
}

type CollectionView = {
  title: string;
  detail?: string;
  action?: 'cash' | 'earnings';
};

/** `done`: công việc đã xong. Khách trả trước thì thẻ hiện từ lúc nhận việc để thợ khỏi hỏi thu tiền mặt. */
export function collectionView(
  collection: TechnicianCollection,
  done = true,
): CollectionView | null {
  // PAY-6 và mục 10: chỉ READY cho báo thu. Lượt cổng còn hạn giữ quyền thanh toán để tránh thu hai lần.
  const expiresAt = collection.expiresAt && vietnamTime.format(new Date(collection.expiresAt));
  const paidAt = collection.paidAt && vietnamTime.format(new Date(collection.paidAt));
  switch (collection.state) {
    case 'NOT_READY':
      return null;
    case 'READY':
      return {
        title: 'Khách cần trả',
        detail: collection.total > 0 ? 'Khách cũng có thể thanh toán qua ứng dụng.' : undefined,
        action: 'cash',
      };
    case 'GATEWAY_PENDING':
      return {
        title: 'Khách đang thanh toán qua app',
        detail: expiresAt ? 'Hạn thanh toán: ' + expiresAt : undefined,
      };
    case 'DEBT_REPORTED':
      return { title: 'Đã báo chưa thu được tiền' };
    case 'PAID':
      if (!done)
        return {
          title: 'Khách đã trả trước qua app',
          detail: 'Không thu tiền mặt của khách. Làm xong, phần của bạn vào Thu nhập.',
        };
      return { title: 'Đã thanh toán', detail: paidAt || undefined, action: 'earnings' };
  }
}

// ADR-0009 mục 4: dùng T từ booking cho cả hiển thị và xác nhận số tiền.
export function collectionAmount(collection: TechnicianCollection) {
  return currency.format(collection.total);
}
