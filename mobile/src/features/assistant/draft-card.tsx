import type { AssistantBookingDraft } from '@homecare/shared';
import { router } from 'expo-router';
import { CalendarClock, Clock3 } from 'lucide-react-native';
import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import {
  BookingButton,
  BookingChip,
  BookingLoading,
  BookingNotice,
} from '../customer/booking/booking-controls';
import {
  formatBookingAmount,
  formatBookingDay,
  formatBookingTime,
  getBookingDays,
  getBookingSlots,
} from '../customer/booking/booking-draft';
import {
  draftAddressLine,
  draftEnd,
  draftMinutesLeft,
  sameInstant,
  vietnamDayOf,
} from './assistant-state';
import { CardFrame, CardLine, QuoteLines } from './card-parts';
import type { DraftView } from './use-draft-actions';

const endTimeFormat = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  hour: '2-digit',
  minute: '2-digit',
});

/**
 * Thẻ lịch nháp (BOOKING_DRAFT): dịch vụ, giờ, địa chỉ, báo giá, ô chọn giờ và nút Xác nhận.
 * Chưa có lịch nào cho tới khi khách bấm Xác nhận trước `expiresAt` (ADR-0010, luong-nghiep-vu.md mục 5.2).
 */
export function DraftCard({
  draft,
  view,
  now,
  onSelectTime,
  onConfirm,
}: {
  draft: AssistantBookingDraft;
  view: DraftView;
  now: number;
  onSelectTime: (start: string) => void;
  onConfirm: () => void;
}) {
  const [picking, setPicking] = useState(false);
  const [pickDay, setPickDay] = useState<string>();

  const start = view.start ?? draft.scheduledStart;
  const end = view.start ? draftEnd(draft, view.start) : draft.scheduledEnd;
  const minutesLeft = draftMinutesLeft(draft, now);
  const expired = minutesLeft === 0;
  const receipt = view.receipt;
  // Đang gửi, chờ gửi lại hoặc đã đặt: không đổi giờ được nữa.
  const locked = view.pending || !!view.retry || !!receipt;
  const timeChecked = !view.start || view.availability?.state === 'available';
  const canConfirm = !!view.retry || (!expired && timeChecked);

  const badge = receipt ? 'Đã đặt' : expired ? 'Hết hạn' : 'Chưa đặt';
  const badgeTone = receipt ? 'emerald' : expired ? 'slate' : 'amber';

  return (
    <CardFrame title="Lịch nháp" icon={CalendarClock} badge={badge} badgeTone={badgeTone}>
      <View className="gap-2">
        <CardLine label="Dịch vụ" value={draft.serviceTitle} />
        <CardLine
          label="Thời gian"
          value={`${formatBookingTime(start)} – ${endTimeFormat.format(new Date(end))}`}
        />
        <CardLine
          label="Địa chỉ"
          value={`${draft.address.label}: ${draftAddressLine(draft.address)}`}
        />
      </View>
      <QuoteLines quote={draft.quote} />
      {!receipt && (
        <Text className="text-xs leading-5 text-slate-500">
          Giá chốt khi bạn xác nhận: HomeCare tính lại như khi tự đặt lịch.
        </Text>
      )}

      {receipt ? (
        <View className="gap-3">
          <View accessibilityLiveRegion="polite" className="gap-1 rounded-2xl bg-emerald-50 p-3">
            <Text className="font-semibold text-emerald-800">
              Đã đặt lịch {receipt.code}. HomeCare đang tìm kỹ thuật viên cho bạn.
            </Text>
            <Text className="text-sm text-emerald-800">
              {formatBookingTime(receipt.scheduledStart)} · Tổng dự kiến{' '}
              {formatBookingAmount(receipt.total)}
            </Text>
          </View>
          <BookingButton
            label="Xem lịch hẹn"
            variant="secondary"
            onPress={() =>
              router.navigate({
                pathname: '/customer/schedule',
                params: { bookingId: receipt.id },
              })
            }
          />
        </View>
      ) : (
        <>
          {expired && !view.retry ? (
            <BookingNotice message="Lịch nháp đã hết hạn. Nhắn trợ lý để chuẩn bị lịch mới." />
          ) : (
            <>
              {!view.retry && (
                <Text className="text-sm text-slate-600">Còn {minutesLeft} phút để xác nhận.</Text>
              )}
              {!locked && (
                <BookingButton
                  label={picking ? 'Đóng chọn giờ' : 'Đổi giờ'}
                  variant="secondary"
                  onPress={() => setPicking((open) => !open)}
                />
              )}
              {picking && !locked && (
                <TimePicker
                  now={now}
                  day={pickDay ?? vietnamDayOf(start)}
                  selected={start}
                  onSelectDay={setPickDay}
                  onSelectTime={onSelectTime}
                />
              )}
              <AvailabilityNotice view={view} />
            </>
          )}

          {!!view.error && <BookingNotice message={view.error} error />}
          {view.debt && (
            <BookingButton
              label="Thanh toán công nợ"
              variant="secondary"
              onPress={() => router.push('/customer/payment')}
            />
          )}
          {!!view.retry && (
            <BookingNotice message="Chưa nhận được xác nhận. Thử lại để kiểm tra kết quả với cùng yêu cầu." />
          )}
          {(!expired || !!view.retry) && (
            <BookingButton
              label={view.retry ? 'Thử xác nhận lại' : 'Xác nhận đặt lịch'}
              disabled={!canConfirm}
              busy={view.pending}
              onPress={onConfirm}
            />
          )}
        </>
      )}
    </CardFrame>
  );
}

function AvailabilityNotice({ view }: { view: DraftView }) {
  if (!view.start || view.retry) return null;
  switch (view.availability?.state) {
    case 'checking':
      return <BookingLoading label="Đang kiểm tra khung giờ…" />;
    case 'unavailable':
      return (
        <BookingNotice
          message="Không còn kỹ thuật viên phù hợp trong khung giờ này. Vui lòng chọn giờ khác."
          error
        />
      );
    case 'error':
      return (
        <BookingNotice
          message={view.availability.message ?? 'Chưa kiểm tra được khung giờ. Vui lòng chọn lại.'}
          error
        />
      );
    default:
      return null;
  }
}

/** Ô chọn giờ: cùng ngày, khung giờ và luật 2 giờ đến 30 ngày như màn đặt lịch (HC-37). */
function TimePicker({
  now,
  day,
  selected,
  onSelectDay,
  onSelectTime,
}: {
  now: number;
  day: string;
  selected: string;
  onSelectDay: (day: string) => void;
  onSelectTime: (start: string) => void;
}) {
  const days = getBookingDays(now);
  const slots = getBookingSlots(day, now);

  return (
    <View className="gap-3 rounded-2xl bg-slate-50 p-3">
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View className="flex-row gap-2">
          {days.map((item) => (
            <BookingChip
              key={item}
              title={formatBookingDay(item)}
              selected={item === day}
              onPress={() => onSelectDay(item)}
            />
          ))}
        </View>
      </ScrollView>
      <View className="flex-row items-center gap-2">
        <Clock3 size={16} color="#475569" />
        <Text className="font-semibold text-slate-700">Khung giờ · {formatBookingDay(day)}</Text>
      </View>
      <View className="flex-row flex-wrap gap-2">
        {slots.map((slot) => (
          <BookingChip
            key={slot.startsAt}
            title={slot.time}
            selected={sameInstant(slot.startsAt, selected)}
            disabled={!slot.available}
            onPress={() => onSelectTime(slot.startsAt)}
          />
        ))}
      </View>
      {!slots.some((slot) => slot.available) && (
        <BookingNotice message="Ngày này đã hết giờ đặt. Vui lòng chọn ngày khác." />
      )}
      <Text className="text-sm leading-5 text-slate-600">
        Đặt trước ít nhất 2 giờ và tối đa 30 ngày theo giờ Việt Nam.
      </Text>
    </View>
  );
}
