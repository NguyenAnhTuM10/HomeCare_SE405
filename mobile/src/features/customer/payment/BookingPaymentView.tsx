import { ArrowLeft, Banknote, Check, LockKeyhole, QrCode, ShieldCheck } from 'lucide-react-native';
import { router, useFocusEffect, useNavigation } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import type { BookingDetail } from '@homecare/shared';
import { confirmDialog } from './confirm-dialog';
import {
  canChoosePaymentMethod,
  currency,
  effectivePaymentMethod,
  formatPaymentTime,
  isSettledPayment,
  paymentState,
} from './payment-state';
import { useBookingPayment } from './use-booking-payment';

const states = {
  ready: '',
  unavailable: 'Lịch chỉ có thể thanh toán sau khi kỹ thuật viên hoàn thành công việc.',
  paid: 'Đã thanh toán',
  refunded: 'Đã hoàn tiền',
  'cash-pending': 'Kỹ thuật viên đã báo thu tiền mặt. Bạn đã trả tiền cho kỹ thuật viên chưa?',
  'cash-disputed':
    'Bạn đã báo chưa trả tiền mặt. HomeCare đang xử lý khiếu nại, bạn chưa cần thanh toán lại.',
  'cash-dispute-closed':
    'HomeCare đã kiểm tra và ghi nhận bạn chưa trả khoản này. Bạn có thể trả qua app.',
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
  const navigation = useNavigation<{ setParams: (params: { bookingId?: string }) => void }>();
  const settled = isSettledPayment(state);
  // Tab Thanh toán nhớ mã lịch của lần mở trước. Rời màn khi hóa đơn đã xong thì bỏ mã đó, để lần sau
  // khách thấy danh sách hóa đơn cần trả thay vì "Đã thanh toán" của lịch cũ. Dùng navigation của chính
  // màn này vì lúc rời đi router đã trỏ sang màn khác.
  useFocusEffect(
    useCallback(
      () => () => {
        if (settled) navigation.setParams({ bookingId: undefined });
      },
      [navigation, settled],
    ),
  );
  const locked = Boolean(operation || readError || checking);
  // AC6: cash-disputed không hiện phương thức nào, khách không có lối trả lần hai qua cổng.
  const showMethods = canChoosePaymentMethod(state);
  const gatewayPending = state === 'gateway-pending';
  // Admin đã kết luận chưa trả thì tiền mặt đóng hẳn, kể cả sau một lượt qua cổng thất bại.
  const cashClosed = details?.payment?.cashDecision === 'UNPAID';
  const gatewayOnly = gatewayPending || cashClosed;
  const cashOnly = !gatewayOnly && details?.booking.total === 0;
  const effectiveMethod = gatewayOnly
    ? 'GATEWAY'
    : effectivePaymentMethod(state, cashOnly, selected);
  // Chặn bấm hai lần khi hộp xác nhận "chưa trả" đang mở (chống hai request cash-unpaid).
  const confirming = useRef(false);

  function reportUnpaid() {
    if (confirming.current) return;
    confirming.current = true;
    const done = () => {
      confirming.current = false;
    };
    confirmDialog(
      'Báo chưa trả tiền mặt',
      'Xác nhận bạn chưa trả tiền cho kỹ thuật viên?',
      'Báo chưa trả',
      () => {
        done();
        void act('cash-unpaid');
      },
      done,
    );
  }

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
                <Text className="text-lg font-bold text-cyan-900">
                  Số tiền kỹ thuật viên báo đã thu: {currency.format(details.payment.amount)}
                </Text>
              )}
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
              {state === 'cash-disputed' && (
                <Pressable
                  accessibilityRole="button"
                  className="mt-2 min-h-12 items-center justify-center rounded-2xl bg-cyan-400 px-4 active:bg-cyan-300"
                  onPress={() => router.push('/customer/disputes')}
                >
                  <Text className="font-bold text-slate-950">Xem khiếu nại</Text>
                </Pressable>
              )}
              {state === 'paid' && (
                <Pressable
                  accessibilityRole="button"
                  className="mt-2 min-h-12 items-center justify-center rounded-2xl bg-cyan-400 px-4 active:bg-cyan-300"
                  onPress={() =>
                    router.push({
                      pathname: '/customer/schedule',
                      params: { bookingId: details.booking.id },
                    })
                  }
                >
                  <Text className="font-bold text-slate-950">Xem lịch hẹn và đánh giá</Text>
                </Pressable>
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
                  locked || (id === 'GATEWAY' && cashOnly) || (id === 'CASH' && gatewayOnly);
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
                      <Text className="text-sm text-slate-600">
                        {id === 'CASH' && cashClosed
                          ? 'Khoản này chỉ có thể trả qua app.'
                          : description}
                      </Text>
                    </View>
                    {active && <Check size={18} color="#0e7490" />}
                  </Pressable>
                );
              })}
              {effectiveMethod === 'CASH' && (
                <Text className="text-sm leading-5 text-slate-600">
                  Vui lòng trả {currency.format(details.booking.total)} cho kỹ thuật viên. Màn này
                  sẽ tự cập nhật khi kỹ thuật viên báo đã thu.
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
                  secondary
                  onPress={reportUnpaid}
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
  secondary = false,
}: {
  label: string;
  disabled: boolean;
  onPress: () => void;
  secondary?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      className={`min-h-12 flex-row items-center justify-center gap-2 rounded-2xl px-4 py-2 ${disabled ? 'bg-slate-400' : secondary ? 'border border-slate-500 bg-transparent' : 'bg-cyan-400 active:bg-cyan-300'}`}
      disabled={disabled}
      onPress={onPress}
    >
      <ShieldCheck size={18} color={secondary && !disabled ? '#fff' : '#020617'} />
      <Text
        className={`shrink text-center font-bold ${secondary && !disabled ? 'text-white' : 'text-slate-950'}`}
      >
        {label}
      </Text>
    </Pressable>
  );
}
