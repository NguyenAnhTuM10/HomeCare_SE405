/**
 * Đặt kiểm định từ hồ sơ máy theo spec mục 4.1, 6.1 và 6.4.
 * Dùng đúng bước địa chỉ và giờ của Đặt lịch, cùng khóa cho lần gửi chưa rõ kết quả.
 */
import { bookResaleInspectionSchema, type ResaleListing } from '@homecare/shared';
import { randomUUID } from 'expo-crypto';
import { router } from 'expo-router';
import { ReceiptText } from 'lucide-react-native';
import { useRef, useState, type RefObject } from 'react';
import { Text, View } from 'react-native';
import { BookingButton, BookingNotice } from '@/features/customer/booking/booking-controls';
import { BookingDebtNotice } from '@/features/customer/booking/booking-debt-notice';
import { BookingSchedule } from '@/features/customer/booking/booking-details';
import { isBookableTime } from '@/features/customer/booking/booking-draft';
import { useBookingSchedule } from '@/features/customer/booking/use-booking-schedule';
import type { ScheduleAttempt } from '@/features/customer/schedule/schedule-state';
import { ApiError } from '@/lib/api-client';
import { inspectionFees, inspectionTotals } from './listing-state';
import {
  getInspectionOptions,
  makeInspectionRequest,
  resaleError,
  sendInspectionRequest,
} from './resale-api';
import { ResaleLoading, ResaleScreen, useResaleResource } from './resale-screen';

export function InspectionBooking({
  listing,
  back,
  attempt,
  onBooked,
}: {
  listing: ResaleListing;
  back: () => void;
  onBooked: () => void;
  attempt: RefObject<ScheduleAttempt | null>;
}) {
  const flow = useBookingSchedule();
  const options = useResaleResource(getInspectionOptions);
  const option = options.data?.find((item) => item.category === listing.category);
  const [addingAddress, setAddingAddress] = useState(false);
  const [error, setError] = useState('');
  const [debtBlocked, setDebtBlocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(attempt.current !== null);
  const sending = useRef(false);
  const body = bookResaleInspectionSchema.safeParse({
    addressId: flow.address?.id,
    scheduledStart: flow.scheduledStart,
  });

  async function submit() {
    if (sending.current) return;
    let request = attempt.current;
    if (!request) {
      if (!body.success || !option || addingAddress) return;
      if (!isBookableTime(body.data.scheduledStart, Date.now(), flow.demo)) {
        setError('Khung giờ đã quá gần thời điểm hiện tại. Vui lòng chọn giờ khác.');
        return;
      }
      request = makeInspectionRequest(null, listing.id, body.data, randomUUID);
    }

    // Có thể máy chủ đã đặt lịch trước khi mất mạng; gửi lại nguyên yêu cầu, kể cả khi giờ đã qua.
    sending.current = true;
    attempt.current = request;
    setBusy(true);
    setError('');
    setDebtBlocked(false);
    try {
      const { bookingId } = await sendInspectionRequest(request);
      attempt.current = null;
      setRetry(false);
      back();
      onBooked();
      router.navigate({ pathname: '/customer/schedule', params: { bookingId } });
    } catch (cause) {
      const uncertain =
        !(cause instanceof ApiError) ||
        cause.status === 0 ||
        cause.status >= 500 ||
        cause.code === 'IDEMPOTENCY_IN_PROGRESS';
      if (!uncertain) attempt.current = null;
      setRetry(uncertain);
      setDebtBlocked(cause instanceof ApiError && cause.code === 'CUSTOMER_DEBT_OVERDUE');
      setError(resaleError(cause));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <ResaleScreen
      title="Đặt kiểm định"
      back={() => {
        if (!sending.current) back();
      }}
    >
      {option && (
        <>
          {!retry && (
            <BookingSchedule
              flow={flow}
              locked={busy}
              addingAddress={addingAddress}
              onAddingAddress={setAddingAddress}
            />
          )}
          {/* Mục 6.4: hiện đủ phí trước khi xác nhận, dùng thẻ nền tối như tóm tắt đặt lịch. */}
          <View className="gap-3 rounded-3xl bg-slate-950 p-4">
            <View className="flex-row items-center gap-3">
              <View className="h-10 w-10 items-center justify-center rounded-2xl bg-white/10">
                <ReceiptText size={20} color="#ffffff" />
              </View>
              <Text accessibilityRole="header" className="flex-1 text-lg font-bold text-white">
                Chi phí kiểm định
              </Text>
            </View>
            {inspectionFees(option).map((line) => (
              <Text key={line} className="text-sm font-semibold text-slate-100">
                {line}
              </Text>
            ))}
            <View className="gap-1 border-t border-white/20 pt-3">
              <Text className="text-sm font-bold text-white">
                Máy đạt trả {inspectionTotals(option).passed}, không đạt trả{' '}
                {inspectionTotals(option).failed}
              </Text>
              <Text className="text-sm text-slate-300">Trả một lần, sau khi KTV kiểm xong.</Text>
            </View>
            {debtBlocked ? (
              <BookingDebtNotice />
            ) : (
              !!error && <BookingNotice message={error} error />
            )}
            {retry && (
              <BookingNotice message="Chưa nhận được xác nhận. Thử lại để kiểm tra kết quả với cùng yêu cầu." />
            )}
            <BookingButton
              label={retry ? 'Thử xác nhận lại' : 'Xác nhận đặt kiểm định'}
              variant="confirm"
              busy={busy}
              disabled={
                !retry &&
                (!body.success ||
                  addingAddress ||
                  !isBookableTime(body.data.scheduledStart, flow.now, flow.demo))
              }
              onPress={() => void submit()}
            />
          </View>
        </>
      )}
      {!option && (
        <>
          <ResaleLoading
            label="Đang tải phí kiểm định…"
            error={
              options.error ??
              (options.data ? 'Hiện chưa có dịch vụ kiểm định cho loại máy này.' : undefined)
            }
            retry={options.reload}
          />
          {retry && (
            <BookingButton label="Thử xác nhận lại" busy={busy} onPress={() => void submit()} />
          )}
          {retry && !!error && <BookingNotice message={error} error />}
        </>
      )}
    </ResaleScreen>
  );
}
