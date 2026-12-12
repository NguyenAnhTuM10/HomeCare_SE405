import { ArrowLeft, Banknote, Check, LockKeyhole, QrCode, ShieldCheck } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, Text, View } from 'react-native';
import type { BookingDetail } from '@homecare/shared';
import { currency, formatPaymentTime, paymentState } from './payment-state';
import { useBookingPayment } from './use-booking-payment';

const states = {
  ready: '',
  unavailable: 'Lịch chỉ có thể thanh toán sau khi kỹ thuật viên hoàn thành công việc.',
  paid: 'Đã thanh toán',
  refunded: 'Đã hoàn tiền',
  'cash-pending': 'Kỹ thuật viên đã báo thu tiền mặt. Bạn đã trả tiền cho kỹ thuật viên chưa?',
  'cash-disputed': 'Đã ghi nhận phản hồi chưa trả tiền mặt.',
  'gateway-pending': 'Đang chờ cổng thanh toán xác nhận giao dịch.',
  'gateway-expired': 'Phiên thanh toán đã hết hạn. Bạn có thể mở phiên mới.',
  'gateway-cancelled': 'Phiên thanh toán đã bị hủy.',
  'gateway-failed': 'Giao dịch chưa thành công. Bạn có thể thử lại.',
};

const methods = [
  {
    id: 'GATEWAY',
    label: 'Trả qua app',
    description: 'VNPay Sandbox · Thẻ hoặc VietQR',
    Icon: QrCode,
  },
  { id: 'CASH', label: 'Tiền mặt', description: 'Trả trực tiếp cho kỹ thuật viên', Icon: Banknote },
] as const;

export function BookingPaymentView({
  bookingId,
  onBack,
}: {
  bookingId: string;
  onBack: () => void;
}) {
  const { details, readError, actionError, operation, refresh, act } = useBookingPayment(bookingId);
  const [selected, setSelected] = useState<'GATEWAY' | 'CASH'>('GATEWAY');
  const [checking, setChecking] = useState(false);
  const state = details ? paymentState(details.booking, details.payment) : 'unavailable';
  const locked = Boolean(operation || readError || checking);
  const showMethods = !['unavailable', 'paid', 'refunded', 'cash-pending'].includes(state);
  const gatewayPending = state === 'gateway-pending';
  const cashDisputed = state === 'cash-disputed';
  const cashOnly = details?.booking.total === 0;
  const effectiveMethod = cashOnly ? 'CASH' : gatewayPending || cashDisputed ? 'GATEWAY' : selected;

  async function checkStatus() {
    setChecking(true);
    await refresh();
    setChecking(false);
  }

  return (
    <>
      <Pressable
        accessibilityRole="button"
        className="min-h-12 flex-row items-center gap-2"
        onPress={onBack}
      >
        <ArrowLeft size={18} color="#334155" />
        <Text className="font-semibold text-slate-700">Hóa đơn cần thanh toán</Text>
      </Pressable>
      {!details && !readError && <ActivityIndicator accessibilityLabel="Đang tải thanh toán" />}
      {(readError || actionError) && (
        <Text accessibilityRole="alert" className="rounded-2xl bg-rose-50 p-4 text-rose-800">
          {readError ?? actionError}
        </Text>
      )}
      {details && (
        <>
          {state !== 'ready' && (
            <View className="gap-1 rounded-2xl border border-cyan-200 bg-cyan-50 p-4">
              <Text accessibilityLiveRegion="polite" className="font-semibold text-cyan-900">
                {states[state]}
              </Text>
              {state === 'cash-pending' && details.payment && (
                <Text className="text-sm text-cyan-900">
                  Tự xác nhận lúc {formatPaymentTime(details.payment.expiresAt)} nếu chưa có phản
                  hồi.
                </Text>
              )}
              {state === 'paid' && details.payment?.paidAt && (
                <Text className="text-sm text-cyan-900">
                  {formatPaymentTime(details.payment.paidAt)}
                </Text>
              )}
            </View>
          )}
          {showMethods && (
            <View
              accessibilityRole="radiogroup"
              className="gap-3 rounded-3xl border border-slate-200 bg-white p-5"
            >
              <Text accessibilityRole="header" className="text-lg font-bold text-slate-950">
                Phương thức thanh toán
              </Text>
              {methods.map(({ id, label, description, Icon }) => {
                const active = effectiveMethod === id;
                const disabled =
                  locked ||
                  (id === 'GATEWAY' && cashOnly) ||
                  (id === 'CASH' && (gatewayPending || cashDisputed));
                return (
                  <Pressable
                    key={id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: active, disabled }}
                    onPress={() => setSelected(id)}
                    disabled={disabled}
                    className={`flex-row items-center gap-3 rounded-2xl border p-3 ${active ? 'border-cyan-400 bg-cyan-50' : 'border-slate-200 bg-white'} ${disabled && !active ? 'opacity-50' : ''}`}
                  >
                    <View className="h-10 w-10 items-center justify-center rounded-xl bg-cyan-100">
                      <Icon size={20} color="#0e7490" />
                    </View>
                    <View className="flex-1">
                      <Text className="font-bold text-slate-950">{label}</Text>
                      <Text className="text-sm text-slate-600">{description}</Text>
                    </View>
                    {active && <Check size={18} color="#0e7490" />}
                  </Pressable>
                );
              })}
              {effectiveMethod === 'CASH' && (
                <Text className="text-sm leading-5 text-slate-600">
                  Trả tiền cho kỹ thuật viên sau khi hoàn thành dịch vụ. Kiểm tra lại tại đây khi kỹ
                  thuật viên báo đã thu.
                </Text>
              )}
            </View>
          )}
          <PaymentSummary booking={details.booking}>
            {operation ? (
              <ActivityIndicator accessibilityLabel="Đang xử lý thanh toán" color="#67e8f9" />
            ) : state === 'cash-pending' ? (
              <>
                <ActionButton
                  disabled={locked}
                  label="Xác nhận đã trả tiền"
                  onPress={() => void act('cash-paid')}
                />
                <ActionButton
                  disabled={locked}
                  label="Tôi chưa trả tiền"
                  onPress={() =>
                    Alert.alert(
                      'Báo chưa trả tiền mặt',
                      'Xác nhận bạn chưa trả tiền cho kỹ thuật viên?',
                      [
                        { text: 'Quay lại', style: 'cancel' },
                        { text: 'Báo chưa trả', onPress: () => void act('cash-unpaid') },
                      ],
                    )
                  }
                />
              </>
            ) : showMethods && effectiveMethod === 'GATEWAY' && details.booking.total > 0 ? (
              <ActionButton
                disabled={locked}
                label={gatewayPending ? 'Tiếp tục qua app' : 'Xác nhận thanh toán'}
                onPress={() => void act('checkout')}
              />
            ) : null}
          </PaymentSummary>
        </>
      )}
      {(details || readError) && (
        <Pressable
          accessibilityRole="button"
          disabled={Boolean(operation || checking)}
          onPress={() => void checkStatus()}
          className="min-h-12 items-center justify-center rounded-2xl border border-slate-200 bg-white px-4"
        >
          <Text className="font-semibold text-cyan-800">
            {checking ? 'Đang cập nhật…' : 'Cập nhật trạng thái'}
          </Text>
        </Pressable>
      )}
    </>
  );
}

function PaymentSummary({
  booking,
  children,
}: {
  booking: BookingDetail;
  children?: React.ReactNode;
}) {
  return (
    <View className="gap-4 rounded-3xl bg-slate-950 p-5">
      <View className="flex-row items-center gap-3">
        <View className="h-11 w-11 items-center justify-center rounded-2xl bg-slate-800">
          <LockKeyhole size={20} color="#fff" />
        </View>
        <Text accessibilityRole="header" className="flex-1 text-lg font-bold text-white">
          Tóm tắt thanh toán
        </Text>
      </View>
      <SummaryRow label="Mã đơn" value={booking.code} />
      <SummaryRow label="Dịch vụ" value={booking.service.title} />
      <SummaryRow label="Tiền dịch vụ" value={currency.format(booking.serviceAmount)} />
      <SummaryRow label="Phí dịch vụ" value={currency.format(booking.platformFee)} />
      {booking.discount > 0 && (
        <SummaryRow label="Giảm giá" value={currency.format(-booking.discount)} />
      )}
      <View className="gap-3 border-t border-slate-700 pt-4">
        <SummaryRow label="Tổng thanh toán" value={currency.format(booking.total)} strong />
        {children}
      </View>
    </View>
  );
}

function SummaryRow({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <View className="flex-row items-start justify-between gap-4">
      <Text className={strong ? 'font-bold text-white' : 'text-slate-300'}>{label}</Text>
      <Text
        className={`flex-1 text-right font-bold ${strong ? 'text-xl text-cyan-300' : 'text-white'}`}
      >
        {value}
      </Text>
    </View>
  );
}

function ActionButton({
  label,
  disabled,
  onPress,
}: {
  label: string;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      className={`min-h-12 flex-row items-center justify-center gap-2 rounded-2xl px-4 py-2 ${disabled ? 'bg-slate-400' : 'bg-cyan-400 active:bg-cyan-300'}`}
      disabled={disabled}
      onPress={onPress}
    >
      <ShieldCheck size={18} color="#020617" />
      <Text className="shrink text-center font-bold text-slate-950">{label}</Text>
    </Pressable>
  );
}
