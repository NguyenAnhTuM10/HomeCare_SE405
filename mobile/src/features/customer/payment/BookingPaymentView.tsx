import { ArrowLeft, Banknote, Check, LockKeyhole, QrCode, ShieldCheck } from 'lucide-react-native';
import { router, useFocusEffect, useNavigation } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import type { BookingDetail } from '@homecare/shared';
import {
  canChoosePaymentMethod,
  currency,
  effectivePaymentMethod,
  formatPaymentTime,
  isSettledPayment,
  paymentState,
} from './payment-state';
import { PaymentResult } from '@/components/PaymentResult';
import { useBookingPayment } from './use-booking-payment';

const states = {
  ready: '',
  unavailable:
    'Lịch này chưa có gì để thanh toán. Lịch kiểm định trả một lần sau khi thợ kiểm xong.',
  debt: 'Lịch này đã được ghi nợ. Vui lòng bấm Trả nợ ở mục Khoản cần thanh toán phía trên.',
  paid: 'Đã thanh toán',
  refunded: 'Đã hoàn tiền',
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
  const {
    details,
    readError,
    actionError,
    checkingOut,
    refresh,
    checkout,
    returned,
    dismissResult,
  } = useBookingPayment(bookingId);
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
  // Trả xong rồi thì lỗi mở cổng của lần bấm trước không còn ý nghĩa.
  const shownError = readError ?? (settled ? null : actionError);
  const locked = Boolean(checkingOut || readError || checking);
  const showMethods = canChoosePaymentMethod(state);
  const gatewayPending = state === 'gateway-pending';
  const cashOnly = details?.booking.total === 0;
  const effectiveMethod = effectivePaymentMethod(state, cashOnly, selected);
  const done = details?.booking.status === 'WORK_DONE' || details?.booking.status === 'COMPLETED';
  const paidInCash = state === 'paid' && details?.payment?.method === 'CASH';

  async function checkStatus() {
    setChecking(true);
    await refresh();
    setChecking(false);
  }

  const openSchedule = () => router.push({ pathname: '/customer/schedule', params: { bookingId } });

  return (
    <>
      {returned && state === 'paid' && details ? (
        <PaymentResult
          receipt={{
            ok: true,
            amount: currency.format(details.booking.total),
            rows: details.payment?.paidAt
              ? [['Lúc', formatPaymentTime(details.payment.paidAt)]]
              : undefined,
            next: done
              ? 'Cảm ơn bạn. Hãy đánh giá kỹ thuật viên để lần sau được phục vụ tốt hơn.'
              : 'Bạn đã trả trước. Thợ làm xong là lịch hoàn tất, không thu thêm tiền mặt.',
          }}
          primary={{
            label: done ? 'Xem lịch hẹn và đánh giá' : 'Xem lịch hẹn',
            onPress: () => {
              dismissResult();
              openSchedule();
            },
          }}
          secondary={{ label: 'Đóng', onPress: dismissResult }}
          onClose={dismissResult}
        />
      ) : null}
      <Pressable
        accessibilityRole="button"
        className="min-h-12 flex-row items-center gap-2"
        onPress={onBack}
      >
        <ArrowLeft size={18} color="#334155" />
        <Text className="font-semibold text-slate-700">Hóa đơn cần thanh toán</Text>
      </Pressable>
      {!details && !readError && <ActivityIndicator accessibilityLabel="Đang tải thanh toán" />}
      {!!shownError && (
        <Text accessibilityRole="alert" className="rounded-2xl bg-rose-50 p-4 text-rose-800">
          {shownError}
        </Text>
      )}
      {details && (
        <>
          {state !== 'ready' && (
            <View className="gap-1 rounded-2xl border border-cyan-200 bg-cyan-50 p-4">
              <Text accessibilityLiveRegion="polite" className="font-semibold text-cyan-900">
                {states[state]}
              </Text>
              {state === 'paid' && details.payment?.paidAt && (
                <Text className="text-sm text-cyan-900">
                  {formatPaymentTime(details.payment.paidAt)}
                </Text>
              )}
              {paidInCash && (
                <>
                  <Text className="text-sm text-cyan-900">Kỹ thuật viên đã ghi nhận tiền mặt.</Text>
                  <Pressable
                    accessibilityRole="button"
                    className="mt-2 min-h-12 items-center justify-center rounded-2xl border border-cyan-200 px-4"
                    onPress={() =>
                      router.push({
                        pathname: '/customer/support-chat',
                        params: { bookingId },
                      })
                    }
                  >
                    <Text className="font-semibold text-cyan-900">Báo sai thông tin</Text>
                  </Pressable>
                </>
              )}
              {state === 'paid' && (
                <Pressable
                  accessibilityRole="button"
                  className="mt-2 min-h-12 items-center justify-center rounded-2xl bg-cyan-400 px-4 active:bg-cyan-300"
                  onPress={openSchedule}
                >
                  <Text className="font-bold text-slate-950">
                    {done ? 'Xem lịch hẹn và đánh giá' : 'Xem lịch hẹn'}
                  </Text>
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
                  locked || (id === 'GATEWAY' && cashOnly) || (id === 'CASH' && gatewayPending);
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
                        {id === 'GATEWAY' && cashOnly
                          ? 'Đơn 0 đ được kỹ thuật viên ghi nhận.'
                          : description}
                      </Text>
                    </View>
                    {active && <Check size={18} color="#0e7490" />}
                  </Pressable>
                );
              })}
              {effectiveMethod === 'CASH' && (
                <Text className="text-sm leading-5 text-slate-600">
                  {done ? 'Vui lòng trả' : 'Khi thợ làm xong, bạn trả'}{' '}
                  {currency.format(details.booking.total)} cho kỹ thuật viên. Kỹ thuật viên sẽ ghi
                  nhận trên ứng dụng của họ.
                </Text>
              )}
            </View>
          )}
          <PaymentSummary booking={details.booking}>
            {checkingOut ? (
              <ActivityIndicator accessibilityLabel="Đang xử lý thanh toán" color="#67e8f9" />
            ) : showMethods && effectiveMethod === 'GATEWAY' && details.booking.total > 0 ? (
              <ActionButton
                disabled={locked}
                label={gatewayPending ? 'Tiếp tục qua app' : 'Xác nhận thanh toán'}
                onPress={() => void checkout()}
              />
            ) : null}
          </PaymentSummary>
        </>
      )}
      {(details || readError) && (
        <Pressable
          accessibilityRole="button"
          disabled={Boolean(checkingOut || checking)}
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
