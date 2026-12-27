import type { BookingDetail } from '@homecare/shared';
import { CircleCheck, ReceiptText } from 'lucide-react-native';
import { Text, View } from 'react-native';
import { BookingButton, BookingField, BookingNotice, BookingPanel } from './booking-controls';
import { BookingDebtNotice } from './booking-debt-notice';
import { formatBookingAddress, formatBookingAmount, formatBookingTime } from './booking-draft';
import type { useBookingFlow } from './use-booking-flow';
import { openTab } from '@/lib/navigation';
import { canPay } from '../payment/payment-state';

export function BookingSummary({
  flow,
  locked,
  addingAddress,
}: {
  flow: ReturnType<typeof useBookingFlow>;
  locked: boolean;
  addingAddress: boolean;
}) {
  const { quote, error, pending, retryBody } = flow;
  // Nút "Xác nhận" chỉ hiện khi đã có báo giá còn đúng với lựa chọn; chưa có thì là nút "Xem báo giá".
  const canConfirm = !!quote && flow.canQuote;

  return (
    <View className="gap-4">
      <BookingPanel title="Mã ưu đãi và ghi chú" icon={ReceiptText}>
        <BookingField
          label="Mã ưu đãi"
          value={flow.voucherCode}
          editable={!locked && !addingAddress}
          maxLength={50}
          autoCapitalize="characters"
          onChangeText={flow.actions.setVoucher}
        />
        {flow.catalog.data?.options.vouchers.map(({ code }) => (
          <BookingButton
            key={code}
            label={`Dùng mã ${code}`}
            onPress={() => flow.actions.setVoucher(code)}
            disabled={locked || addingAddress}
            variant="secondary"
          />
        ))}
        <BookingField
          label="Ghi chú (không bắt buộc)"
          value={flow.note}
          editable={!locked && !addingAddress}
          maxLength={500}
          multiline
          onChangeText={flow.actions.setNote}
        />
      </BookingPanel>

      <View className="gap-4 rounded-3xl bg-slate-950 p-4">
        <View className="flex-row items-center gap-3">
          <View className="h-11 w-11 items-center justify-center rounded-2xl bg-white/10">
            <ReceiptText size={21} color="#ffffff" />
          </View>
          <View className="flex-1">
            <Text accessibilityRole="header" className="font-bold text-white">
              Tóm tắt đặt lịch
            </Text>
            <Text className="text-sm leading-5 text-slate-300">
              Giá này giữ nguyên sau khi đặt.
            </Text>
          </View>
        </View>
        {!!flow.service && <SummaryLine label="Dịch vụ" value={flow.service.title} />}
        {!!flow.scheduledStart && (
          <SummaryLine label="Lịch hẹn" value={formatBookingTime(flow.scheduledStart)} />
        )}
        {!!flow.address && (
          <SummaryLine label="Địa chỉ" value={formatBookingAddress(flow.address)} />
        )}
        {!!flow.technician && (
          <SummaryLine label="Kỹ thuật viên ưu tiên" value={flow.technician.name} />
        )}
        {!!quote && (
          <View className="gap-3 border-t border-white/20 pt-4">
            {quote.lines.map((line, index) => (
              <SummaryLine
                key={`${line.kind}-${index}`}
                label={line.label}
                value={formatBookingAmount(line.amount)}
              />
            ))}
            <SummaryLine label="Tổng tiền" value={formatBookingAmount(quote.total)} />
            {!!quote.note && <Text className="text-sm leading-5 text-slate-300">{quote.note}</Text>}
          </View>
        )}
        {/* Bị chặn vì nợ thì thay thông báo lỗi chung bằng thẻ có số nợ và nút trả (HC-106). */}
        {flow.debtBlocked ? (
          <BookingDebtNotice />
        ) : (
          error && <BookingNotice message={error} error />
        )}
        {canConfirm || retryBody ? (
          <>
            {!!retryBody && (
              <BookingNotice message="Chưa nhận được xác nhận. Thử lại để kiểm tra kết quả với cùng yêu cầu." />
            )}
            <BookingButton
              label={retryBody ? 'Thử xác nhận lại' : 'Xác nhận đặt lịch'}
              variant="confirm"
              disabled={addingAddress}
              busy={pending === 'submit'}
              onPress={() => void flow.actions.submitBooking()}
            />
          </>
        ) : (
          <BookingButton
            label="Xem báo giá"
            variant="confirm"
            disabled={!flow.canQuote || addingAddress}
            busy={pending === 'quote'}
            onPress={() => void flow.actions.requestQuote()}
          />
        )}
      </View>
    </View>
  );
}

function SummaryLine({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row justify-between gap-4">
      <Text className="flex-1 text-sm text-slate-300">{label}</Text>
      <Text className="flex-1 text-right text-sm font-bold text-white">{value}</Text>
    </View>
  );
}

export function BookingReceipt({
  receipt,
  onReset,
}: {
  receipt: BookingDetail;
  onReset: () => void;
}) {
  // Biên nhận đọc địa chỉ đã chụp trong lịch, không đọc sổ địa chỉ vì khách có thể sửa sau đó.
  const { addressSnapshot } = receipt;
  const payNow = canPay(receipt);
  const address = [
    addressSnapshot.line1,
    addressSnapshot.ward,
    addressSnapshot.district,
    addressSnapshot.city,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <BookingPanel title="Đặt lịch thành công" icon={CircleCheck}>
      <Text
        accessibilityLiveRegion="polite"
        className="rounded-2xl bg-emerald-50 p-3 font-semibold text-emerald-800"
      >
        HomeCare đang tìm kỹ thuật viên cho lịch hẹn của bạn.
      </Text>
      <View className="gap-2 rounded-2xl bg-slate-50 p-4">
        <Text className="text-sm text-slate-600">Mã lịch hẹn</Text>
        <Text selectable className="text-lg font-bold text-slate-950">
          {receipt.code}
        </Text>
        <Text className="font-semibold text-slate-800">{receipt.service.title}</Text>
        <Text className="text-slate-600">{formatBookingTime(receipt.scheduledStart)}</Text>
        {!!address && <Text className="text-slate-600">{address}</Text>}
        <Text className="font-bold text-slate-950">
          Tổng tiền {formatBookingAmount(receipt.total)}
        </Text>
      </View>
      {/* Xóa biên nhận trước khi đi để lần sau mở tab Đặt lịch là biểu mẫu mới. */}
      {payNow && (
        <>
          <Text className="text-sm leading-5 text-slate-600">
            Trả ngay thì thợ không thu tiền mặt. Nếu hủy lịch, tiền về Ví HomeCare, chỉ trừ phí hủy
            muộn nếu có.
          </Text>
          <BookingButton
            label="Trả ngay qua app"
            onPress={() => {
              onReset();
              openTab({ pathname: '/customer/payment', params: { bookingId: receipt.id } });
            }}
          />
        </>
      )}
      <BookingButton
        label={payNow ? 'Trả sau, xem lịch hẹn' : 'Xem lịch hẹn'}
        variant={payNow ? 'secondary' : 'primary'}
        onPress={() => {
          onReset();
          openTab({ pathname: '/customer/schedule', params: { bookingId: receipt.id } });
        }}
      />
      <BookingButton label="Đặt lịch mới" variant="secondary" onPress={onReset} />
    </BookingPanel>
  );
}
