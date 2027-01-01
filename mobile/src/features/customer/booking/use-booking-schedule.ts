/**
 * Hook chọn ngày, giờ và địa chỉ dùng chung cho đặt dịch vụ và đặt kiểm định (spec mục 6.4).
 * Màn kiểm định chỉ cần lịch và địa chỉ nên không tải danh mục dịch vụ ở đây.
 */
import type { AddressView } from '@homecare/shared';
import { useEffect, useState } from 'react';
import { ApiError } from '@/lib/api-client';
import { useDemoEnabled } from '@/features/demo/use-demo';
import { listAddresses } from '../address/address-api';
import { bookingNow } from './booking-draft';

export function bookingError(error: unknown) {
  return error instanceof ApiError ? error.message : 'Có lỗi xảy ra. Vui lòng thử lại.';
}

export function useBookingSchedule(onChange: () => void = () => {}) {
  const [addressList, setAddressList] = useState<{ data?: AddressView[]; error?: string }>({});
  const [addressReload, setAddressReload] = useState(0);
  const [day, setDay] = useState<string>();
  const [scheduledStart, setScheduledStart] = useState<string>();
  const [addressId, setAddressId] = useState<string>();
  const [now, setNow] = useState(Date.now);
  const demo = useDemoEnabled();

  const address = addressList.data?.find((item) => item.id === addressId);

  useEffect(() => {
    // Cập nhật "bây giờ" mỗi 30 giây để khung giờ quá gần tự bị khóa khi khách để màn hình lâu.
    const interval = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    let active = true;
    // Sau khi tải lại, giữ địa chỉ khách đang chọn nếu vẫn còn; nếu không thì lấy địa chỉ mặc định.
    // Cờ active chặn việc cập nhật state sau khi màn đã đóng hoặc lựa chọn đã đổi.
    void listAddresses().then(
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

  function refreshNow() {
    setNow(Date.now());
  }

  function clearTime() {
    setDay(undefined);
    setScheduledStart(undefined);
  }

  function selectDay(next: string) {
    if (next === day) return;
    setDay(next);
    setScheduledStart(undefined);
    onChange();
  }

  function selectSlot(next: string) {
    refreshNow();
    setScheduledStart(next);
    onChange();
  }

  // Chỉ có ở bản trình bày: thợ nhận là đi luôn, không phải chờ tới khung giờ. Bấm lại thì lấy giờ mới.
  function selectNow() {
    refreshNow();
    setDay(undefined);
    setScheduledStart(bookingNow(Date.now()));
    onChange();
  }

  function selectAddress(next: string) {
    setAddressId(next);
    onChange();
  }

  function addAddress(saved: AddressView) {
    setAddressList(({ data }) => ({ data: [saved, ...(data ?? [])] }));
    selectAddress(saved.id);
  }

  return {
    now,
    demo,
    refreshNow,
    addressList,
    address,
    day,
    scheduledStart,
    clearTime,
    actions: {
      selectDay,
      selectSlot,
      selectNow,
      selectAddress,
      addAddress,
      retryAddresses: () => {
        setAddressList({});
        setAddressReload((count) => count + 1);
      },
    },
  };
}
