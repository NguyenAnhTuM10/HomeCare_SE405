import { router, useLocalSearchParams } from 'expo-router';
import { WalletCards } from 'lucide-react-native';
import { ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CustomerDebts } from './CustomerDebts';
import { BookingChooser } from './BookingChooser';
import { BookingPaymentView } from './BookingPaymentView';
import { isBookingId } from './payment-state';

function clearBooking() {
  router.setParams({ bookingId: '' });
}

export default function PaymentScreen() {
  const { bookingId } = useLocalSearchParams<{ bookingId?: string }>();
  return (
    <SafeAreaView className="flex-1 bg-slate-50" edges={['top', 'left', 'right']}>
      <ScrollView contentContainerClassName="mx-auto w-full max-w-2xl gap-4 px-4 py-5">
        <View className="flex-row items-center gap-4 rounded-3xl border border-slate-200 bg-white p-5">
          <View className="h-12 w-12 items-center justify-center rounded-2xl bg-cyan-100">
            <WalletCards size={24} color="#0e7490" />
          </View>
          <Text accessibilityRole="header" className="flex-1 text-2xl font-bold text-slate-950">
            Thanh toán dịch vụ chăm sóc nhà
          </Text>
        </View>
        <CustomerDebts />
        {isBookingId(bookingId) ? (
          <BookingPaymentView key={bookingId} bookingId={bookingId} onBack={clearBooking} />
        ) : (
          <BookingChooser onSelect={(id) => router.setParams({ bookingId: id })} />
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
