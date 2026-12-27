import { ReviewCard } from './review-card';
import { RepairQuotes } from './repair-quotes';
import {
  ServerEvent,
  type BookingDetail,
  type BookingListItem,
  type BookingListResponse,
  type BookingPayment,
} from '@homecare/shared';
import { randomUUID } from 'expo-crypto';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import {
  ArrowLeft,
  CalendarDays,
  ChevronRight,
  Clock3,
  CreditCard,
  MapPin,
  UserRound,
} from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  formatBookingAmount,
  formatBookingDay,
  formatBookingTime,
  getBookingDays,
  getBookingSlots,
} from '@/features/customer/booking/booking-draft';
import { ChatButton } from '@/features/chat/chat-button';
import { ApiError } from '@/lib/api-client';
import { useRealtime, useRealtimeReconnect } from '@/lib/realtime';
import { isBookingId } from '@/features/customer/payment/payment-state';
import {
  cancelMyBooking,
  confirmBookingSatisfaction,
  getBookingPayment,
  getMyBooking,
  listMyBookings,
  rescheduleMyBooking,
} from './schedule-api';
import {
  allowedActions,
  canRebookTechnician,
  bookingDetailDisplay,
  paymentButton,
  paymentLine,
  disputeWindow,
  mergeBookingPage,
  nextScheduleAttempt,
  scheduleTabs,
  shouldSwitchTab,
  statusLabels,
  type ScheduleAttempt,
  type ScheduleTab,
} from './schedule-state';

const emptyPage: BookingListResponse = { items: [], nextCursor: null };

function errorMessage(cause: unknown) {
  return cause instanceof ApiError ? cause.message : 'Không thể kết nối máy chủ. Vui lòng thử lại.';
}

function confirmAction(title: string, message: string, label: string, onConfirm: () => void) {
  if (Platform.OS === 'web') {
    if (window.confirm(`${title}\n\n${message}`)) onConfirm();
    return;
  }
  Alert.alert(title, message, [
    { text: 'Để sau', style: 'cancel' },
    { text: label, style: label === 'Hủy lịch' ? 'destructive' : 'default', onPress: onConfirm },
  ]);
}

function ActionButton({
  label,
  onPress,
  disabled = false,
  destructive = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  destructive?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      className={`min-h-12 items-center justify-center rounded-xl border px-4 ${destructive ? 'border-rose-200 bg-rose-50' : 'border-indigo-200 bg-indigo-50'} ${disabled ? 'opacity-50' : ''}`}
    >
      <Text className={`font-semibold ${destructive ? 'text-rose-700' : 'text-indigo-700'}`}>
        {label}
      </Text>
    </Pressable>
  );
}

function DetailLine({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row justify-between gap-4 border-b border-slate-100 py-2">
      <Text className="flex-1 text-slate-600">{label}</Text>
      <Text className="flex-1 text-right font-semibold text-slate-950">{value}</Text>
    </View>
  );
}

function BookingCard({ booking, onPress }: { booking: BookingListItem; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className="gap-3 rounded-3xl border border-slate-200 bg-white p-4 active:bg-slate-50"
    >
      <View className="flex-row items-start justify-between gap-2">
        <View className="flex-1">
          <Text className="text-lg font-bold text-slate-950">{booking.service.title}</Text>
          {/* Spec đồ cũ mục 6.1: nhận diện lịch kiểm định trong danh sách và chi tiết. */}
          {booking.service.domain === 'INSPECTION' && (
            <Text className="my-1 self-start rounded-full bg-sky-50 px-3 py-1 text-xs font-bold text-sky-700">
              Kiểm định
            </Text>
          )}
          <Text className="text-sm text-slate-500">{booking.code}</Text>
        </View>
        <ChevronRight size={20} color="#64748b" />
      </View>
      <View className="self-start rounded-full bg-indigo-50 px-3 py-1">
        <Text className="text-sm font-semibold text-indigo-700">
          {statusLabels[booking.status]}
        </Text>
      </View>
      <View className="flex-row items-center gap-2">
        <Clock3 size={16} color="#64748b" />
        <Text className="text-slate-700">{formatBookingTime(booking.scheduledStart)}</Text>
      </View>
      <View className="flex-row items-center gap-2">
        <MapPin size={16} color="#64748b" />
        <Text numberOfLines={2} className="flex-1 text-slate-700">
          {[booking.address.label, booking.address.line1].filter(Boolean).join(' · ') ||
            'Địa chỉ đã lưu trong lịch'}
        </Text>
      </View>
      <Text className="text-right text-lg font-bold text-slate-950">
        {formatBookingAmount(booking.total)}
      </Text>
    </Pressable>
  );
}

export default function ScheduleScreen() {
  const { bookingId } = useLocalSearchParams<{ bookingId?: string }>();
  const id = isBookingId(bookingId) ? bookingId : null;
  const [tab, setTab] = useState<ScheduleTab>('upcoming');
  const [page, setPage] = useState<BookingListResponse>(emptyPage);
  const [loadedDetail, setLoadedDetail] = useState<BookingDetail | null>(null);
  const detail = loadedDetail?.id === id ? loadedDetail : null;
  const detailDisplay = detail ? bookingDetailDisplay(detail) : null;
  const [payment, setPayment] = useState<BookingPayment | null>(null);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [rescheduling, setRescheduling] = useState(false);
  const [day, setDay] = useState<string | null>(null);
  const [scheduledStart, setScheduledStart] = useState<string | null>(null);
  // Số thứ tự yêu cầu tải: mỗi lần tải mới (hoặc rời màn hình) tăng số này, phản hồi mang số cũ bị
  // bỏ qua để kết quả đến muộn (tab/lịch trước) không ghi đè dữ liệu đang xem.
  const requestVersion = useRef(0);
  // Giữ lần thử hành động gần nhất (kèm Idempotency-Key) để bấm lại sau lỗi vẫn gửi cùng key.
  const attempt = useRef<ScheduleAttempt | null>(null);

  // `quiet`: tải ngầm khi có thông báo, giữ nguyên dữ liệu đang xem (không hiện vòng quay, không xóa
  // màn nếu lỗi mạng) vì khách không chủ động bấm tải lại.
  const reload = useCallback(
    async (quiet = false) => {
      const version = ++requestVersion.current;
      if (!quiet) setLoading(true);
      setLoadingMore(false);
      if (!quiet) setError(null);
      try {
        if (id) {
          const booking = await getMyBooking(id);
          if (version !== requestVersion.current) return;
          setLoadedDetail(booking);
          if (!quiet) {
            setPayment(null);
            setPaymentError(null);
          }
          try {
            const result = await getBookingPayment(id);
            if (version === requestVersion.current) {
              setPayment(result.payment);
              setPaymentError(null);
            }
          } catch {
            if (version === requestVersion.current && !quiet)
              setPaymentError('Chưa thể tải thông tin phương thức thanh toán.');
          }
        } else {
          const result = await listMyBookings(tab);
          if (version !== requestVersion.current) return;
          setPage(result);
        }
      } catch (cause) {
        if (version !== requestVersion.current || quiet) return;
        if (id) setLoadedDetail(null);
        else setPage(emptyPage);
        setError(errorMessage(cause));
      } finally {
        if (version === requestVersion.current) setLoading(false);
      }
    },
    [id, tab],
  );

  // Thông báo thuộc về lịch vừa thao tác. Hủy kiểm định rồi đặt lại từ Đồ cũ sẽ mở thẳng lịch mới, nên phải
  // xóa dòng "Đã hủy lịch" của lịch cũ khi đổi lịch.
  useEffect(() => setNotice(null), [id]);

  const focused = useRef(false);
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      void reload();
      return () => {
        focused.current = false;
        ++requestVersion.current;
      };
    }, [reload]),
  );

  // Mỗi lần lịch đổi trạng thái (thợ nhận, đang đến, làm xong…) server đều gửi thông báo cho khách,
  // nên dùng luôn tín hiệu này để màn đang mở tự cập nhật. Chỉ tải khi màn đang hiện và khách không
  // đang gửi lệnh (lệnh xong tự tải lại). Đang tải dở thì tải lại bình thường để vẫn báo lỗi nếu có.
  const refreshOpenScreen = () => {
    if (focused.current && !busy) void reload(!loading);
  };
  useRealtime(ServerEvent.NOTIFICATION_CREATED, refreshOpenScreen);
  // Sự kiện gửi lúc mất kết nối (kể cả khi app ở nền) không được phát lại, nên nối lại thì đọc lại.
  useRealtimeReconnect(refreshOpenScreen);
  // Riêng lúc thợ bắt đầu làm (ARRIVED → IN_PROGRESS) server không gửi thông báo để tránh làm phiền,
  // nên khi thợ đã đến, màn chi tiết tự hỏi lại mỗi 15 giây cho tới khi trạng thái đổi.
  const waitingForStart = detail?.status === 'ARRIVED' && !busy;
  useFocusEffect(
    useCallback(() => {
      if (!waitingForStart) return;
      const timer = setInterval(() => void reload(true), 15_000);
      return () => clearInterval(timer);
    }, [reload, waitingForStart]),
  );

  async function loadMore() {
    if (!page.nextCursor || loadingMore) return;
    const cursor = page.nextCursor;
    const version = ++requestVersion.current;
    setLoadingMore(true);
    setError(null);
    try {
      const result = await listMyBookings(tab, cursor);
      if (version === requestVersion.current) setPage((prior) => mergeBookingPage(prior, result));
    } catch (cause) {
      if (version !== requestVersion.current) return;
      setError(errorMessage(cause));
      if (cause instanceof ApiError && cause.code === 'VALIDATION_FAILED') void reload();
    } finally {
      if (version === requestVersion.current) setLoadingMore(false);
    }
  }

  async function perform(action: 'cancel' | 'reschedule' | 'satisfaction') {
    if (!detail || busy) return;
    // Kiểm lại điều kiện nút ngay lúc gửi vì thời gian hoặc trạng thái có thể đã đổi từ lúc vẽ.
    const actions = allowedActions(detail, payment?.method);
    if (
      (action === 'cancel' && !actions.cancel) ||
      (action === 'reschedule' && (!actions.reschedule || !scheduledStart)) ||
      (action === 'satisfaction' && !actions.satisfaction)
    )
      return;
    // `body` là phần nội dung phân biệt yêu cầu: lý do hủy, giờ mới, hoặc mã lịch khi xác nhận.
    const body =
      action === 'cancel' ? reason.trim() : action === 'reschedule' ? scheduledStart! : detail.id;
    const currentAttempt = nextScheduleAttempt(
      attempt.current,
      detail.id,
      action,
      body,
      randomUUID,
    );
    attempt.current = currentAttempt;
    const key = currentAttempt.key;
    setBusy(true);
    setError(null);
    try {
      if (action === 'cancel') {
        const { cancellationFee } = await cancelMyBooking(detail.id, reason, key);
        const refunded =
          detail.paymentStatus === 'PAID' ? ' Tiền đã trả được hoàn vào Ví HomeCare.' : '';
        setNotice(
          cancellationFee.amount > 0
            ? `Đã hủy lịch. Phí hủy: ${formatBookingAmount(cancellationFee.amount)}.${refunded}`
            : `Đã hủy lịch, không phát sinh phí.${refunded}`,
        );
      } else if (action === 'reschedule') {
        await rescheduleMyBooking(detail.id, scheduledStart!, key);
        setNotice('Đã đổi giờ hẹn. Vui lòng kiểm tra lại kỹ thuật viên được phân công.');
      } else {
        await confirmBookingSatisfaction(detail.id, key);
        setNotice('Đã ghi nhận xác nhận hài lòng của bạn.');
      }
      // Thành công thì bỏ key: lần bấm sau là một yêu cầu mới.
      attempt.current = null;
      setRescheduling(false);
      await reload();
    } catch (cause) {
      setError(errorMessage(cause));
      if (
        cause instanceof ApiError &&
        [
          'BOOKING_INVALID_TRANSITION',
          'BOOKING_GUARD_FAILED',
          'BOOKING_VERSION_CONFLICT',
          'EARNING_NOT_READY',
          'EARNING_HELD',
        ].includes(cause.code)
      ) {
        await reload();
        setError(errorMessage(cause));
      }
    } finally {
      setBusy(false);
    }
  }

  function confirmCancel() {
    confirmAction(
      'Hủy lịch hẹn?',
      'Phí hủy có thể áp dụng nếu gần giờ hẹn hoặc kỹ thuật viên đã xuất phát. Máy chủ sẽ tính phí chính xác.' +
        (detail?.paymentStatus === 'PAID' ? ' Tiền còn lại về Ví HomeCare ngay.' : ''),
      'Hủy lịch',
      () => void perform('cancel'),
    );
  }

  // Phương thức thanh toán lấy từ API payments, cần cho điều kiện nút "Xác nhận hài lòng".
  const actions = detail ? allowedActions(detail, payment?.method) : null;
  const complaintWindow = detail ? disputeWindow(detail) : null;
  const days = rescheduling ? getBookingDays(Date.now()) : [];
  const slots = day ? getBookingSlots(day, Date.now()) : [];
  const address = detail
    ? [
        detail.addressSnapshot.label,
        detail.addressSnapshot.line1,
        detail.addressSnapshot.ward,
        detail.addressSnapshot.district,
        detail.addressSnapshot.city,
      ]
        .filter(Boolean)
        .join(', ')
    : '';

  return (
    <SafeAreaView edges={['top', 'left', 'right']} className="flex-1 bg-slate-50">
      <View className="flex-row items-center gap-3 border-b border-slate-200 bg-white px-4 py-3">
        {id && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Quay lại danh sách"
            onPress={() => router.setParams({ bookingId: '' })}
            className="p-2"
          >
            <ArrowLeft size={22} color="#334155" />
          </Pressable>
        )}
        <View className="h-11 w-11 items-center justify-center rounded-2xl bg-indigo-100">
          <CalendarDays size={22} color="#4338ca" />
        </View>
        <Text accessibilityRole="header" className="text-xl font-bold text-slate-950">
          {id ? 'Chi tiết lịch hẹn' : 'Lịch của tôi'}
        </Text>
      </View>
      {!id && (
        <View className="border-b border-slate-200 bg-white">
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerClassName="gap-2 px-4 py-3"
          >
            {scheduleTabs.map((item) => (
              <Pressable
                key={item.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: tab === item.id }}
                onPress={() => {
                  // Bấm lại tab đang chọn: không xóa danh sách vì sẽ không có lần tải lại.
                  if (!shouldSwitchTab(tab, item.id)) return;
                  setTab(item.id);
                  setPage(emptyPage);
                  setNotice(null);
                }}
                className={`min-h-11 justify-center rounded-full px-4 ${tab === item.id ? 'bg-indigo-600' : 'bg-slate-100'}`}
              >
                <Text
                  className={`font-semibold ${tab === item.id ? 'text-white' : 'text-slate-700'}`}
                >
                  {item.label}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      )}
      <ScrollView className="flex-1" contentContainerClassName="gap-4 px-4 py-4 pb-8">
        {notice && (
          <Text
            accessibilityLiveRegion="polite"
            className="rounded-2xl bg-emerald-50 p-3 text-emerald-800"
          >
            {notice}
          </Text>
        )}
        {error && (
          <Text accessibilityRole="alert" className="rounded-2xl bg-rose-50 p-3 text-rose-800">
            {error}
          </Text>
        )}
        {loading && <ActivityIndicator accessibilityLabel="Đang tải lịch hẹn" />}
        {id ? (
          <>
            {detail && (
              <View className="gap-4 rounded-3xl border border-slate-200 bg-white p-5">
                <View>
                  <Text className="text-xl font-bold text-slate-950">{detail.service.title}</Text>
                  {/* Spec đồ cũ mục 6.1: nhận diện lịch kiểm định trong danh sách và chi tiết. */}
                  {detail.service.domain === 'INSPECTION' && (
                    <Text className="my-1 self-start rounded-full bg-sky-50 px-3 py-1 text-xs font-bold text-sky-700">
                      Kiểm định
                    </Text>
                  )}
                  <Text className="text-slate-500">{detail.code}</Text>
                </View>
                <View className="self-start rounded-full bg-indigo-50 px-3 py-1">
                  <Text className="font-semibold text-indigo-700">
                    {statusLabels[detail.status]}
                  </Text>
                </View>
                <DetailLine
                  label="Thời gian"
                  value={`${formatBookingTime(detail.scheduledStart)} – ${formatBookingTime(detail.scheduledEnd)}`}
                />
                <View className="flex-row items-start gap-2">
                  <MapPin size={17} color="#64748b" />
                  <Text className="flex-1 text-slate-700">
                    {address || 'Địa chỉ chưa có thông tin chi tiết'}
                  </Text>
                </View>
                <View className="flex-row items-start gap-2">
                  <UserRound size={17} color="#64748b" />
                  <Text className="flex-1 text-slate-700">
                    {detail.technician?.name ??
                      (detail.status === 'PENDING_DISPATCH'
                        ? 'Đang tìm kỹ thuật viên'
                        : 'Thông tin kỹ thuật viên đang cập nhật')}
                  </Text>
                </View>
                <DetailLine label="Giá dịch vụ" value={formatBookingAmount(detail.serviceAmount)} />
                <DetailLine label="Phí nền tảng" value={formatBookingAmount(detail.platformFee)} />
                {detail.discount > 0 && (
                  <DetailLine label="Giảm giá" value={`−${formatBookingAmount(detail.discount)}`} />
                )}
                <DetailLine label="Tổng tiền" value={formatBookingAmount(detail.total)} />
                {paymentError && (
                  <Text accessibilityRole="alert" className="text-amber-700">
                    {paymentError}
                  </Text>
                )}
                <View className="flex-row items-center gap-2">
                  <CreditCard size={17} color="#64748b" />
                  <Text className="flex-1 text-slate-700">
                    {paymentLine(detail, payment?.method)}
                  </Text>
                </View>
                {!!detail.note && <Text className="text-slate-600">Ghi chú: {detail.note}</Text>}
              </View>
            )}
            {detail && detailDisplay?.reviewTechnician && (
              <ReviewCard
                key={`review-${detail.id}`}
                id={detail.id}
                name={detailDisplay.reviewTechnician.name}
                review={detail.review}
                reload={reload}
              />
            )}
            {actions?.satisfaction && (
              <ActionButton
                label="Xác nhận hài lòng"
                onPress={() =>
                  confirmAction(
                    'Xác nhận hài lòng?',
                    'Xác nhận này sẽ giải ngân sớm thu nhập cho kỹ thuật viên.',
                    'Xác nhận',
                    () => void perform('satisfaction'),
                  )
                }
                disabled={busy}
              />
            )}
            {/* Mục 4.1: người bán duyệt sửa ngay trong chi tiết lịch kiểm định. */}
            {detail &&
              detail.service.domain === 'INSPECTION' &&
              ['ARRIVED', 'IN_PROGRESS', 'WORK_DONE', 'COMPLETED'].includes(detail.status) && (
                <RepairQuotes
                  key={detail.id}
                  id={detail.id}
                  active={['ARRIVED', 'IN_PROGRESS'].includes(detail.status)}
                  reload={reload}
                />
              )}
            {detail && actions && (
              <View className="gap-3">
                <ChatButton key={`${detail.id}:${detail.status}`} bookingId={detail.id} />
                <ActionButton
                  label="Cần hỗ trợ"
                  onPress={() =>
                    router.push({
                      pathname: '/customer/support-chat',
                      params: { bookingId: detail.id },
                    })
                  }
                />
                {complaintWindow && (
                  <ActionButton
                    label="Khiếu nại"
                    onPress={() =>
                      router.push({
                        pathname: '/customer/new-dispute',
                        params: {
                          bookingId: detail.id,
                          window: complaintWindow,
                          domain: detail.service.domain,
                          code: detail.code,
                        },
                      })
                    }
                  />
                )}
                {canRebookTechnician(detail) && (
                  <ActionButton
                    label="Đặt lại thợ này"
                    onPress={() =>
                      router.push({
                        pathname: '/customer/booking',
                        params: { rebookId: detail.id },
                      })
                    }
                  />
                )}
                {actions.tracking && (
                  <ActionButton
                    label="Theo dõi kỹ thuật viên"
                    onPress={() =>
                      router.push({
                        pathname: '/customer/tracking',
                        params: { bookingId: detail.id },
                      })
                    }
                  />
                )}
                {actions.payment && (
                  <ActionButton
                    label={paymentButton(payment, detail.status).label}
                    onPress={() =>
                      router.push({
                        pathname: '/customer/payment',
                        params: { bookingId: detail.id },
                      })
                    }
                  />
                )}
                {actions.reschedule && (
                  <ActionButton
                    label={rescheduling ? 'Đóng chọn giờ' : 'Đổi lịch hẹn'}
                    onPress={() => setRescheduling(!rescheduling)}
                    disabled={busy}
                  />
                )}
                {rescheduling && actions.reschedule && (
                  <View className="gap-3 rounded-3xl border border-slate-200 bg-white p-4">
                    <Text className="font-bold text-slate-950">Chọn giờ hẹn mới</Text>
                    <Text className="text-sm text-slate-600">
                      Trước giờ hẹn ít nhất 2 giờ. Giờ mới trong 30 ngày tới theo giờ Việt Nam.
                    </Text>
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerClassName="gap-2"
                    >
                      {days.map((item) => (
                        <Pressable
                          key={item}
                          accessibilityRole="button"
                          accessibilityState={{ selected: day === item }}
                          onPress={() => {
                            setDay(item);
                            setScheduledStart(null);
                          }}
                          className={`min-h-11 justify-center rounded-xl px-3 ${day === item ? 'bg-indigo-600' : 'bg-slate-100'}`}
                        >
                          <Text className={day === item ? 'text-white' : 'text-slate-700'}>
                            {formatBookingDay(item)}
                          </Text>
                        </Pressable>
                      ))}
                    </ScrollView>
                    <View className="flex-row flex-wrap gap-2">
                      {slots.map((slot) => (
                        <Pressable
                          key={slot.startsAt}
                          accessibilityRole="button"
                          accessibilityState={{
                            selected: scheduledStart === slot.startsAt,
                            disabled: !slot.available,
                          }}
                          disabled={!slot.available}
                          onPress={() => setScheduledStart(slot.startsAt)}
                          className={`min-h-11 justify-center rounded-xl px-3 ${scheduledStart === slot.startsAt ? 'bg-indigo-600' : 'bg-slate-100'} ${!slot.available ? 'opacity-40' : ''}`}
                        >
                          <Text
                            className={
                              scheduledStart === slot.startsAt ? 'text-white' : 'text-slate-700'
                            }
                          >
                            {slot.time}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                    <ActionButton
                      label="Xác nhận đổi lịch"
                      onPress={() => void perform('reschedule')}
                      disabled={!scheduledStart || busy}
                    />
                  </View>
                )}
                {actions.cancel && (
                  <View className="gap-2 rounded-3xl border border-slate-200 bg-white p-4">
                    <Text className="font-semibold text-slate-700">Lý do hủy (không bắt buộc)</Text>
                    <TextInput
                      accessibilityLabel="Lý do hủy"
                      value={reason}
                      onChangeText={setReason}
                      maxLength={500}
                      multiline
                      placeholder="Nhập lý do hủy"
                      placeholderTextColor="#64748b"
                      className="min-h-12 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-slate-950"
                    />
                    <ActionButton
                      label="Hủy lịch"
                      destructive
                      onPress={confirmCancel}
                      disabled={busy}
                    />
                  </View>
                )}
              </View>
            )}
          </>
        ) : (
          <>
            {!loading && !error && page.items.length === 0 && (
              <View className="items-center gap-2 rounded-3xl border border-slate-200 bg-white p-8">
                <CalendarDays size={30} color="#94a3b8" />
                <Text className="text-center text-slate-600">Chưa có lịch hẹn trong mục này.</Text>
              </View>
            )}
            {page.items.map((booking) => (
              <BookingCard
                key={booking.id}
                booking={booking}
                onPress={() => {
                  setNotice(null);
                  setReason('');
                  setRescheduling(false);
                  // Xóa ngày/giờ đã chọn để không mang giờ mới của lịch trước sang lịch này.
                  setDay(null);
                  setScheduledStart(null);
                  router.setParams({ bookingId: booking.id });
                }}
              />
            ))}
            {page.nextCursor && (
              <ActionButton
                label={loadingMore ? 'Đang tải...' : 'Tải thêm lịch'}
                onPress={() => void loadMore()}
                disabled={loadingMore}
              />
            )}
          </>
        )}
        {error && !loading && <ActionButton label="Thử lại" onPress={() => void reload()} />}
      </ScrollView>
    </SafeAreaView>
  );
}
