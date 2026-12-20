import { mobilePaymentReturnUrl } from '@homecare/shared';
import { randomUUID } from 'expo-crypto';
import { useFocusEffect } from 'expo-router';
import { openAuthSessionAsync } from 'expo-web-browser';
import { useCallback, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { ApiError } from '@/lib/api-client';
import { confirmCashPayment, getPayment, startCheckout } from './payment-api';
import { paymentState, shouldDiscardPaymentKey, shouldPollPayment } from './payment-state';

const ERROR_MESSAGE = 'Không thể cập nhật thanh toán. Vui lòng thử lại.';
const REFRESH_INTERVAL_MS = 5000;

type Operation = 'checkout' | 'cash-paid' | 'cash-unpaid';

function errorMessage(error: unknown) {
  return error instanceof ApiError ? error.message : ERROR_MESSAGE;
}

export function useBookingPayment(bookingId: string) {
  const [details, setDetails] = useState<Awaited<ReturnType<typeof getPayment>> | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [operation, setOperation] = useState<Operation | null>(null);
  const activeOperation = useRef(false);
  const keys = useRef<Partial<Record<Operation, string>>>({});
  const inFlight = useRef<Promise<void> | null>(null);

  const refresh = useCallback(() => {
    inFlight.current ??= getPayment(bookingId)
      .then((result) => {
        setDetails(result);
        setReadError(null);
      })
      .catch((error: unknown) => {
        if (error instanceof ApiError && [401, 403, 404].includes(error.status)) setDetails(null);
        setReadError(errorMessage(error));
      })
      .finally(() => {
        inFlight.current = null;
      });
    return inFlight.current;
  }, [bookingId]);

  const state =
    details && paymentState(details.booking, details.payment, undefined, details.disputeOpen);
  // HC-105: tự tải lại với mọi trạng thái chưa kết thúc (không chỉ khi đã có khoản PENDING), vì
  // khách có thể đang mở màn lúc thợ báo thu tiền mặt. `refresh` dùng chung inFlight nên không
  // chồng request; lần tải lại chỉ thay `details`, không đụng lựa chọn phương thức của view.
  const pending = Boolean(state && shouldPollPayment(state));
  useFocusEffect(
    useCallback(() => {
      void refresh();
      const onForeground = AppState.addEventListener('change', (state) => {
        if (state === 'active' && !activeOperation.current) void refresh();
      });
      const timer = pending
        ? setInterval(() => {
            if (AppState.currentState === 'active' && !activeOperation.current) void refresh();
          }, REFRESH_INTERVAL_MS)
        : undefined;
      return () => {
        onForeground.remove();
        clearInterval(timer);
      };
    }, [pending, refresh]),
  );

  async function act(action: Operation) {
    if (activeOperation.current || readError || !details) return;
    activeOperation.current = true;
    setOperation(action);
    setActionError(null);
    try {
      await inFlight.current;
      const key = keys.current[action] ?? (keys.current[action] = randomUUID());
      if (action === 'checkout') {
        const checkout = await startCheckout(bookingId, key);
        delete keys.current[action];
        // Một POST phát lại có thể trả phiên đã hết hạn. Kiểm trạng thái hiện tại trước khi mở.
        const current = await getPayment(bookingId);
        if (
          current.payment?.paymentId === checkout.paymentId &&
          paymentState(current.booking, current.payment) === 'gateway-pending'
        ) {
          try {
            await openAuthSessionAsync(checkout.paymentUrl, mobilePaymentReturnUrl(bookingId));
          } catch {
            setActionError('Không thể mở cổng thanh toán. Vui lòng thử lại.');
          }
        }
      } else {
        await confirmCashPayment(bookingId, action === 'cash-paid', key);
        delete keys.current[action];
      }
    } catch (error) {
      // Chỉ giữ key khi máy chủ có thể đã ghi lệnh nhưng app chưa nhận phản hồi.
      if (error instanceof ApiError && shouldDiscardPaymentKey(error.status, error.code)) {
        delete keys.current[action];
      }
      setActionError(errorMessage(error));
    } finally {
      // URL trả về, kể cả khi mở bằng deep link, chỉ kích hoạt việc đọc API này.
      await refresh();
      setOperation(null);
      activeOperation.current = false;
    }
  }

  return { details, readError, actionError, operation, refresh, act };
}
