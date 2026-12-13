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
  const requestInFlight = useRef(false);
  const lastAttempt = useRef<BookingAttempt | null>(null);

  const services = catalog.data?.services.filter((item) => item.domain === domain) ?? [];
  const service = services.find((item) => item.id === serviceId);
  const address = addressList.data?.find((item) => item.id === addressId);
  const area = address ? bookingArea(address) : undefined;
  const canCheckSlot = !!scheduledStart && isBookableTime(scheduledStart, now);
  const hasServiceOptions = !!service && (domain !== 'REPAIR' || !!urgencyId);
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
