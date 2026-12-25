import type {
  CreatePaymentResponse,
  CreateTopUpResponse,
  PaymentDetail,
  TopUpDetail,
} from '@homecare/shared';
import { randomUUID } from 'expo-crypto';
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { api, ApiError } from '@/lib/api-client';
import { openPayment } from '@/lib/open-payment';
import { shouldDiscardPaymentKey } from '../customer/payment/payment-state';
import { canOpenCheckout } from './debt-state';

type Session = CreatePaymentResponse | CreateTopUpResponse;

async function currentSession(session: Session) {
  return 'topUpId' in session
    ? api<TopUpDetail>('/payments/top-ups/' + session.topUpId)
    : api<PaymentDetail>('/payments/' + session.paymentId);
}

export function useDebt<T>(path: string) {
  const [data, setData] = useState<T>();
  const [readError, setReadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);
  const [watchUntil, setWatchUntil] = useState(0);
  // Số tiền vừa trả xong qua cổng, để màn báo thành công một lần.
  const [paidAmount, setPaidAmount] = useState<number | null>(null);
  const version = useRef(0);
  const active = useRef(false);
  const keys = useRef(new Map<string, string>());
  const refresh = useCallback(async () => {
    const current = ++version.current;
    try {
      const result = await api<T>(path);
      if (current === version.current) {
        setData(result);
        setReadError('');
      }
    } catch (error) {
      if (current === version.current) {
        setData(undefined);
        setReadError(
          error instanceof ApiError ? error.message : 'Không thể tải dữ liệu. Vui lòng thử lại.',
        );
      }
    }
  }, [path]);
  useFocusEffect(
    useCallback(() => {
      void refresh();
      const listener = AppState.addEventListener('change', (state) => {
        if (state === 'active') void refresh();
      });
      const timer =
        watchUntil > Date.now()
          ? setInterval(() => {
              if (Date.now() >= watchUntil) {
                clearInterval(timer);
                return;
              }
              if (AppState.currentState === 'active') void refresh();
            }, 4000)
          : undefined;
      return () => {
        ++version.current;
        listener.remove();
        clearInterval(timer);
      };
    }, [refresh, watchUntil]),
  );

  async function run(
    id: string,
    request: (key: string) => Promise<Session | void>,
    returnUrl?: string,
  ) {
    if (active.current || !data) return;
    active.current = true;
    setBusy(true);
    setActionError('');
    try {
      const key = keys.current.get(id) ?? randomUUID();
      keys.current.set(id, key);
      const session = await request(key);
      keys.current.delete(id);
      if (session && returnUrl) {
        // Một Idempotency-Key có thể trả lại phản hồi cũ sau khi IPN đã tới.
        const current = await currentSession(session);
        if (canOpenCheckout(current) && current.amount === session.amount) {
          await openPayment(
            session.paymentUrl,
            returnUrl,
            async () => !canOpenCheckout(await currentSession(session)),
          );
          setWatchUntil(Date.now() + 30000);
          // Tiền đã thu hay chưa do server trả lời, không suy từ việc cửa sổ cổng đóng lại.
          if ((await currentSession(session)).status === 'SUCCEEDED') setPaidAmount(session.amount);
        } else setActionError('Phiên thanh toán đã kết thúc. Vui lòng kiểm tra lại số dư.');
      }
    } catch (error) {
      if (error instanceof ApiError && shouldDiscardPaymentKey(error.status, error.code))
        keys.current.delete(id);
      setActionError(
        error instanceof ApiError
          ? error.message
          : 'Không thể thực hiện yêu cầu. Vui lòng thử lại.',
      );
    } finally {
      await refresh();
      active.current = false;
      setBusy(false);
    }
  }
  function retryRead() {
    setActionError('');
    return refresh();
  }
  return {
    data,
    error: readError || actionError,
    busy,
    run,
    refresh: retryRead,
    paidAmount,
    dismissPaid: () => setPaidAmount(null),
  };
}
