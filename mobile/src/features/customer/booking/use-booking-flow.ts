import type { BookingDetail, QuoteResponse } from '@homecare/shared';
import { randomUUID } from 'expo-crypto';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '@/lib/api-client';
import {
  confirmBooking,
  getBookingQuote,
  loadBookingCatalog,
  loadAvailability,
} from './booking-api';
import {
  bookingArea,
  bookingAttempt,
  isBookableTime,
  toBookingRequest,
  toQuoteRequest,
  type BookingAttempt,
  type BookingDomain,
} from './booking-draft';
import { bookingError, useBookingSchedule } from './use-booking-schedule';

export { bookingError };

type LoadState<T> = { data?: T; error?: string };
type Catalog = Awaited<ReturnType<typeof loadBookingCatalog>>;
type TechnicianOptions = Awaited<ReturnType<typeof loadAvailability>>;

export function useBookingFlow(
  initialDomain: BookingDomain,
  previous?: BookingDetail,
  initialDeviceId?: string,
) {
  const [catalog, setCatalog] = useState<LoadState<Catalog>>({});
  const [catalogReload, setCatalogReload] = useState(0);
  const [technicianReload, setTechnicianReload] = useState(0);
  const [domain, setDomain] = useState(initialDomain);
  const [serviceId, setServiceId] = useState(previous?.service.id);
  const [addOnIds, setAddOnIds] = useState<string[]>([]);
  const [urgencyId, setUrgencyId] = useState<string>();
  const [technician, setTechnician] = useState(previous?.technician);
  const [deviceId, setDeviceId] = useState(initialDeviceId);
  const [voucherCode, setVoucher] = useState('');
  const [note, setNote] = useState('');
  const [technicianQueryResult, setTechnicianQueryResult] = useState<
    LoadState<TechnicianOptions> & { key: string }
  >();
  const [quote, setQuote] = useState<QuoteResponse>();
  const [receipt, setReceipt] = useState<BookingDetail>();
  const [debtBlocked, setDebtBlocked] = useState(false);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState<'quote' | 'submit'>();
  const [retryBody, setRetryBody] = useState<BookingAttempt>();
  // Dùng ref vì hai lần chạm liền nhau xảy ra trước khi state kịp render lại để khóa nút.
  // lastAttempt nhớ body và Idempotency-Key của lần gửi gần nhất để gửi lại không tạo lịch thứ hai.
  const requestInFlight = useRef(false);
  const lastAttempt = useRef<BookingAttempt | null>(null);

  function clearQuote() {
    setDebtBlocked(false);
    setQuote(undefined);
    setError(undefined);
  }

  const {
    now,
    demo,
    refreshNow,
    addressList,
    address,
    day,
    scheduledStart,
    clearTime,
    actions: scheduleActions,
  } = useBookingSchedule(clearQuote);

  const services = catalog.data?.services.filter((item) => item.domain === domain) ?? [];
  const service = services.find((item) => item.id === serviceId);
  const area = address ? bookingArea(address) : undefined;
  const canCheckSlot = !!scheduledStart && isBookableTime(scheduledStart, now, demo);
  const hasServiceOptions = !!service && (domain !== 'REPAIR' || !!urgencyId);
  // Khóa mô tả đúng bộ (dịch vụ, khu vực, giờ) đang chọn. Kết quả tải về mang theo khóa của nó,
  // nên phản hồi cũ đến muộn không bị hiểu là kết quả của lựa chọn mới.
  const technicianQueryKey =
    serviceId && area && scheduledStart && canCheckSlot
      ? JSON.stringify([serviceId, area, scheduledStart, technicianReload])
      : '';
  const technicianOptions =
    technicianQueryResult?.key === technicianQueryKey ? technicianQueryResult : undefined;

  useEffect(() => {
    let active = true;
    void loadBookingCatalog().then(
      (data) => {
        if (active) setCatalog({ data });
      },
      (cause: unknown) => {
        if (active) setCatalog({ error: bookingError(cause) });
      },
    );
    return () => {
      active = false;
    };
  }, [catalogReload]);

  useEffect(() => {
    if (!technicianQueryKey || !serviceId || !scheduledStart || !area) return;
    let active = true;
    void loadAvailability({ serviceId, area, scheduledStart }).then(
      (data) => {
        if (active) setTechnicianQueryResult({ key: technicianQueryKey, data });
      },
      (cause: unknown) => {
        if (active)
          setTechnicianQueryResult({ key: technicianQueryKey, error: bookingError(cause) });
      },
    );
    return () => {
      active = false;
    };
  }, [technicianQueryKey, serviceId, area, scheduledStart]);

  // Phụ phí và mức khẩn cấp thuộc riêng từng dịch vụ nên đổi dịch vụ phải xóa hết.
  function selectService(next: string | undefined) {
    setServiceId(next);
    setAddOnIds([]);
    setUrgencyId(undefined);
    clearQuote();
  }

  function selectDomain(next: BookingDomain) {
    if (next === domain) return;
    setDomain(next);
    selectService(undefined);
  }

  // Chỉ cho xem báo giá khi server xác nhận còn KTV trống. Điều phối kiểm tra riêng KTV ưu tiên.
  const canQuote = hasServiceOptions && !!address && !!technicianOptions?.data?.available;
  const quoteInput = service
    ? toQuoteRequest({ service, addOnIds, urgencyId, voucherCode })
    : undefined;
  const bookingInput =
    quoteInput && address && scheduledStart
      ? toBookingRequest({
          quote: quoteInput,
          addressId: address.id,
          scheduledStart,
          preferredTechnicianId: technician?.id,
          deviceId,
          note,
        })
      : undefined;

  async function requestQuote() {
    if (requestInFlight.current || !canQuote || !quoteInput || !scheduledStart) return;
    if (!isBookableTime(scheduledStart, Date.now(), demo)) {
      refreshNow();
      setError('Khung giờ đã quá gần thời điểm hiện tại. Vui lòng chọn giờ khác.');
      return;
    }
    requestInFlight.current = true;
    setPending('quote');
    clearQuote();
    try {
      setQuote(await getBookingQuote(quoteInput));
    } catch (cause) {
      setError(bookingError(cause));
    } finally {
      requestInFlight.current = false;
      setPending(undefined);
    }
  }

  // Xác nhận đặt lịch. Nếu lần trước chưa rõ kết quả (retryBody) thì gửi lại đúng body và khóa cũ,
  // bỏ qua các kiểm tra phía app vì server có thể đã tạo lịch rồi.
  async function submitBooking() {
    const body = retryBody?.body ?? bookingInput;
    if (requestInFlight.current || !body || (!retryBody && (!quote || !canQuote))) return;
    if (!retryBody && !isBookableTime(body.scheduledStart, Date.now(), demo)) {
      refreshNow();
      setError('Khung giờ đã quá gần thời điểm hiện tại. Vui lòng chọn giờ khác.');
      return;
    }
    requestInFlight.current = true;
    setPending('submit');
    setError(undefined);
    try {
      const attempt = retryBody ?? bookingAttempt(lastAttempt.current, body, randomUUID);
      lastAttempt.current = attempt;
      setReceipt(await confirmBooking(attempt.body, attempt.key));
      setRetryBody(undefined);
    } catch (cause) {
      setError(bookingError(cause));
      // Mất mạng, lỗi 5xx hoặc request trước còn đang chạy: không biết lịch đã tạo hay chưa nên giữ lại
      // để thử lại cùng khóa. Lỗi 4xx khác là bị từ chối hẳn, khách sửa lựa chọn rồi đặt lại.
      const outcomeUncertain =
        !(cause instanceof ApiError) ||
        cause.status === 0 ||
        cause.status >= 500 ||
        cause.code === 'IDEMPOTENCY_IN_PROGRESS';
      setRetryBody(outcomeUncertain ? (lastAttempt.current ?? undefined) : undefined);
      if (!outcomeUncertain) clearPriceAfterRejection(cause);
    } finally {
      requestInFlight.current = false;
      setPending(undefined);
    }
  }

  function clearPriceAfterRejection(cause: unknown) {
    if (!(cause instanceof ApiError)) return;
    // Máy chủ chặn đặt lịch khi còn bất kỳ khoản nợ nào: bật thẻ công nợ và bỏ lần gửi cũ, để lần đặt
    // sau khi trả nợ dùng Idempotency-Key mới chứ không nhận lại câu từ chối cũ.
    if (cause.code === 'CUSTOMER_DEBT_OVERDUE') {
      setDebtBlocked(true);
      lastAttempt.current = null;
    }
    if (cause.code === 'BOOKING_TIME_INVALID') refreshNow();
    setQuote(undefined);
    setTechnicianReload((count) => count + 1);
  }

  // Bắt đầu lịch mới: xóa lựa chọn của lịch vừa đặt, giữ lĩnh vực và địa chỉ vì khách hay dùng lại.
  function reset() {
    setTechnician(null);
    // Lịch kế tiếp không tự gắn lại thiết bị của lịch vừa đặt.
    setDeviceId(undefined);
    // Màn còn nằm trong bộ nhớ: lần sau bấm "Vệ sinh nhà" phải ra nhóm Vệ sinh, không phải nhóm của lịch cũ.
    setDomain(initialDomain);
    selectService(undefined);
    clearTime();
    setVoucher('');
    setNote('');
    setReceipt(undefined);
    lastAttempt.current = null;
    refreshNow();
  }

  return {
    demo,
    catalog,
    addressList,
    technicianOptions,
    technicianQueryKey,
    quote,
    receipt,
    debtBlocked,
    error,
    pending,
    retryBody,
    canQuote,
    now,
    domain,
    services,
    service,
    addOnIds,
    urgencyId,
    day,
    scheduledStart,
    address,
    technician,
    deviceId,
    voucherCode,
    note,
    hasServiceOptions,
    actions: {
      selectDomain,
      selectService,
      ...scheduleActions,
      reset,
      removeDevice: () => setDeviceId(undefined),
      removePreference: () => {
        setTechnician(null);
        clearQuote();
      },
      requestQuote,
      submitBooking,
      setNote,
      retryCatalog: () => {
        setCatalog({});
        setCatalogReload((count) => count + 1);
      },
      retryTechnicians: () => {
        clearQuote();
        setTechnicianReload((count) => count + 1);
      },
      selectUrgency: (next: string) => {
        setUrgencyId(next);
        clearQuote();
      },
      toggleAddOn: (id: string) => {
        setAddOnIds((current) =>
          current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
        );
        clearQuote();
      },
      setVoucher: (value: string) => {
        setVoucher(value);
        clearQuote();
      },
    },
  };
}
