import type { AddressView, BookingDetail, QuoteResponse } from '@homecare/shared';
import { randomUUID } from 'expo-crypto';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '@/lib/api-client';
import {
  confirmBooking,
  getBookingQuote,
  listBookingAddresses,
  loadBookingCatalog,
  loadTechnicianOptions,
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

type LoadState<T> = { data?: T; error?: string };
type Catalog = Awaited<ReturnType<typeof loadBookingCatalog>>;
type TechnicianOptions = Awaited<ReturnType<typeof loadTechnicianOptions>>;

export function bookingError(error: unknown) {
  return error instanceof ApiError ? error.message : 'Có lỗi xảy ra. Vui lòng thử lại.';
}

// HC-37: giữ toàn bộ trạng thái của màn đặt lịch. Luồng: chọn dịch vụ -> giờ -> địa chỉ -> KTV ->
// xem báo giá -> xác nhận. Đổi một lựa chọn phía trước thì bỏ kết quả phía sau đã tính từ lựa chọn cũ,
// để khách không xác nhận theo giá hay KTV không còn đúng.
export function useBookingFlow(initialDomain: BookingDomain) {
  const [catalog, setCatalog] = useState<LoadState<Catalog>>({});
  const [addressList, setAddressList] = useState<LoadState<AddressView[]>>({});
  const [catalogReload, setCatalogReload] = useState(0);
  const [addressReload, setAddressReload] = useState(0);
  const [technicianReload, setTechnicianReload] = useState(0);
  const [domain, setDomain] = useState(initialDomain);
  const [serviceId, setServiceId] = useState<string>();
  const [addOnIds, setAddOnIds] = useState<string[]>([]);
  const [urgencyId, setUrgencyId] = useState<string>();
  const [day, setDay] = useState<string>();
  const [scheduledStart, setScheduledStart] = useState<string>();
  const [addressId, setAddressId] = useState<string>();
  const [preferredTechnicianId, setTechnicianId] = useState<string>();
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
  const [now, setNow] = useState(Date.now);
  // Dùng ref vì hai lần chạm liền nhau xảy ra trước khi state kịp render lại để khóa nút.
  // lastAttempt nhớ body và Idempotency-Key của lần gửi gần nhất để gửi lại không tạo lịch thứ hai.
  const requestInFlight = useRef(false);
  const lastAttempt = useRef<BookingAttempt | null>(null);

  const services = catalog.data?.services.filter((item) => item.domain === domain) ?? [];
  const service = services.find((item) => item.id === serviceId);
  const address = addressList.data?.find((item) => item.id === addressId);
  const area = address ? bookingArea(address) : undefined;
  const canCheckSlot = !!scheduledStart && isBookableTime(scheduledStart, now);
  const hasServiceOptions = !!service && (domain !== 'REPAIR' || !!urgencyId);
  // Khóa mô tả đúng bộ (dịch vụ, khu vực, giờ) đang chọn. Kết quả tải về mang theo khóa của nó,
  // nên phản hồi cũ đến muộn không bị hiểu là kết quả của lựa chọn mới.
  const technicianQueryKey =
    serviceId && area && scheduledStart && canCheckSlot
      ? JSON.stringify([serviceId, area, scheduledStart, technicianReload])
      : '';
  const technicianOptions =
    technicianQueryResult?.key === technicianQueryKey ? technicianQueryResult : undefined;
  const technician = technicianOptions?.data?.technicians.find(
    (item) => item.id === preferredTechnicianId,
  );

  useEffect(() => {
    // Cập nhật "bây giờ" mỗi 30 giây để khung giờ quá gần tự bị khóa khi khách để màn hình lâu.
    const interval = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(interval);
  }, []);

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
    let active = true;
    // Sau khi tải lại, giữ địa chỉ khách đang chọn nếu vẫn còn; nếu không thì lấy địa chỉ mặc định.
    // Cờ active (cả ba effect) chặn việc cập nhật state sau khi màn đã đóng hoặc lựa chọn đã đổi.
    void listBookingAddresses().then(
      (data) => {
        if (!active) return;
        setAddressList({ data });
        setAddressId(
          (current) =>
            data.find((item) => item.id === current)?.id ?? data.find((item) => item.isDefault)?.id,
        );
      },
      (cause: unknown) => {
        if (active) setAddressList({ error: bookingError(cause) });
      },
    );
    return () => {
      active = false;
    };
  }, [addressReload]);

  useEffect(() => {
    if (!technicianQueryKey || !serviceId || !scheduledStart || !area) return;
    let active = true;
    void loadTechnicianOptions({ serviceId, area, scheduledStart }, domain).then(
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
  }, [technicianQueryKey, serviceId, area, scheduledStart, domain]);

  function clearQuote() {
    setDebtBlocked(false);
    setQuote(undefined);
    setError(undefined);
  }

  function changeTechnician(next?: string) {
    setTechnicianId(next);
    clearQuote();
  }

  // Phụ phí và mức khẩn cấp thuộc riêng từng dịch vụ nên đổi dịch vụ phải xóa hết.
  function selectService(next: string | undefined) {
    setServiceId(next);
    setAddOnIds([]);
    setUrgencyId(undefined);
    changeTechnician();
  }

  function selectDomain(next: BookingDomain) {
    if (next === domain) return;
    setDomain(next);
    selectService(undefined);
  }

  function selectDay(next: string) {
    if (next === day) return;
    setDay(next);
    setScheduledStart(undefined);
    changeTechnician();
  }

  function selectSlot(next: string) {
    setNow(Date.now());
    setScheduledStart(next);
    changeTechnician();
  }

  function selectAddress(next: string) {
    setAddressId(next);
    changeTechnician();
  }

  function addAddress(saved: AddressView) {
    setAddressList(({ data }) => ({ data: [saved, ...(data ?? [])] }));
    selectAddress(saved.id);
  }

  // Chỉ cho xem báo giá khi server xác nhận còn KTV trống; KTV ưu tiên (nếu chọn) phải còn trong danh sách.
  const canQuote =
    hasServiceOptions &&
    !!address &&
    !!technicianOptions?.data?.availability.available &&
    (!preferredTechnicianId || !!technician);
  const quoteInput = service
    ? toQuoteRequest({ service, addOnIds, urgencyId, voucherCode })
    : undefined;
  const bookingInput =
    quoteInput && address && scheduledStart
      ? toBookingRequest({
          quote: quoteInput,
          addressId: address.id,
          scheduledStart,
          preferredTechnicianId,
          note,
        })
      : undefined;

  async function requestQuote() {
    if (requestInFlight.current || !canQuote || !quoteInput || !scheduledStart) return;
    if (!isBookableTime(scheduledStart, Date.now())) {
      setNow(Date.now());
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
    if (!retryBody && !isBookableTime(body.scheduledStart, Date.now())) {
      setNow(Date.now());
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
    if (cause.code === 'BOOKING_TIME_INVALID') setNow(Date.now());
    setQuote(undefined);
    setTechnicianReload((count) => count + 1);
  }

  // Bắt đầu lịch mới: xóa lựa chọn của lịch vừa đặt, giữ lĩnh vực và địa chỉ vì khách hay dùng lại.
  function reset() {
    selectService(undefined);
    setDay(undefined);
    setScheduledStart(undefined);
    setVoucher('');
    setNote('');
    setReceipt(undefined);
    lastAttempt.current = null;
    setNow(Date.now());
  }

  return {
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
    voucherCode,
    note,
    hasServiceOptions,
    actions: {
      selectDomain,
      selectService,
      selectDay,
      selectSlot,
      selectAddress,
      addAddress,
      reset,
      changeTechnician,
      requestQuote,
      submitBooking,
      setNote,
      retryCatalog: () => {
        setCatalog({});
        setCatalogReload((count) => count + 1);
      },
      retryAddresses: () => {
        setAddressList({});
        setAddressReload((count) => count + 1);
      },
      retryTechnicians: () => {
        changeTechnician();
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
