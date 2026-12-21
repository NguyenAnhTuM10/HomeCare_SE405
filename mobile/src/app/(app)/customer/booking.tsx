import type { BookingDetail } from '@homecare/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';
import BookingScreen from '@/features/customer/booking';
import {
  BookingLoading,
  BookingButton,
  BookingNotice,
} from '@/features/customer/booking/booking-controls';
import { isBookingId } from '@/features/customer/payment/payment-state';
import { getMyBooking } from '@/features/customer/schedule/schedule-api';

export default function BookingRoute() {
  const { rebookId } = useLocalSearchParams<{ rebookId?: string }>();
  return isBookingId(rebookId) ? <Rebook key={rebookId} id={rebookId} /> : <BookingScreen />;
}

function Rebook({ id }: { id: string }) {
  const [previous, setPrevious] = useState<BookingDetail | null>();
  useEffect(() => {
    let active = true;
    void getMyBooking(id).then(
      (detail) => {
        if (active) setPrevious(detail.status === 'COMPLETED' && detail.technician ? detail : null);
      },
      () => {
        if (active) setPrevious(null);
      },
    );
    return () => {
      active = false;
    };
  }, [id]);
  if (previous)
    return (
      <BookingScreen
        initialDomain={previous.service.domain === 'REPAIR' ? 'REPAIR' : 'CLEANING'}
        previous={previous}
      />
    );
  return (
    <SafeAreaView className="flex-1 justify-center gap-3 px-4">
      {previous === undefined ? (
        <BookingLoading label="Đang tải lịch cũ…" />
      ) : (
        <>
          <BookingNotice error message="Không thể đặt lại thợ từ lịch này." />
          <BookingButton label="Đặt lịch mới" onPress={() => router.replace('/customer/booking')} />
        </>
      )}
    </SafeAreaView>
  );
}
