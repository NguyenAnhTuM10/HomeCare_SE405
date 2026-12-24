/**
 * HC-106: hiện khi máy chủ từ chối đặt lịch vì khách còn nợ (CUSTOMER_DEBT_OVERDUE).
 * Cho khách biết đang nợ bao nhiêu và dẫn thẳng tới mục công nợ; không tự đặt lại lịch sau khi trả.
 */
import type { CustomerDebtListResponse } from '@homecare/shared';
import { View } from 'react-native';
import { useDebt } from '../../debt/use-debt';
import { BookingButton, BookingNotice } from './booking-controls';
import { formatBookingAmount } from './booking-draft';
import { openTab } from '@/lib/navigation';

export function BookingDebtNotice() {
  // useDebt đọc lại mỗi khi màn được mở lại, nên trả nợ xong quay về là số tiền tự cập nhật.
  const { data, error, refresh } = useDebt<CustomerDebtListResponse>('/payments/debts/me');
  // Số tiền chỉ lấy từ máy chủ; chưa đọc được thì vẫn báo lý do bị chặn và vẫn cho đi trả nợ.
  const total = data?.debts.reduce((sum, debt) => sum + debt.amount, 0);
  const message =
    total === 0
      ? 'Bạn đã thanh toán hết nợ. Bấm "Xem báo giá" để đặt lịch tiếp.'
      : total
        ? `Bạn đang nợ ${formatBookingAmount(total)}. Vui lòng thanh toán trước khi đặt lịch mới.`
        : 'Bạn còn khoản nợ. Vui lòng thanh toán trước khi đặt lịch mới.';

  return (
    <View className="gap-2">
      <BookingNotice message={message} error={total !== 0} />
      {!!error && <BookingButton label="Tải lại số nợ" onPress={refresh} variant="secondary" />}
      {total !== 0 && (
        <BookingButton
          label="Trả ngay"
          onPress={() => openTab('/customer/payment')}
          variant="secondary"
        />
      )}
    </View>
  );
}
