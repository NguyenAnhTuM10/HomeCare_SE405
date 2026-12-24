import type { BookingDetail } from '@homecare/shared';
import { BookingButton, BookingNotice } from './booking-controls';
import { router } from 'expo-router';
import { Bot, ClipboardList } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BookingSchedule, BookingTechnicians } from './booking-details';
import type { BookingDomain } from './booking-draft';
import { BookingReceipt, BookingSummary } from './booking-summary';
import { BookingServices } from './booking-services';
import { useBookingFlow } from './use-booking-flow';

export default function BookingScreen({
  initialDomain = 'CLEANING',
  previous,
  deviceId,
  deviceName,
}: {
  initialDomain?: BookingDomain;
  previous?: BookingDetail;
  deviceId?: string;
  deviceName?: string;
}) {
  const flow = useBookingFlow(initialDomain, previous, deviceId);
  const [addingAddress, setAddingAddress] = useState(false);
  const locked = !!flow.pending || !!flow.retryBody;

  return (
    <SafeAreaView edges={['top', 'left', 'right']} className="flex-1 bg-slate-50">
      <View className="flex-row items-center gap-3 border-b border-slate-200 bg-white px-4 py-3">
        <View className="h-11 w-11 items-center justify-center rounded-2xl bg-indigo-100">
          <ClipboardList size={22} color="#4338ca" />
        </View>
        <Text accessibilityRole="header" className="text-xl font-bold text-slate-950">
          Đặt lịch dịch vụ
        </Text>
        {/* HC-58: lối vào màn đặt lịch bằng chat với trợ lý (gói 3). */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Đặt lịch bằng chat với trợ lý"
          onPress={() => router.push('/customer/assistant')}
          className="ml-auto min-h-11 flex-row items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3"
        >
          <Bot size={18} color="#4338ca" />
          <Text className="text-sm font-semibold text-indigo-700">Trợ lý</Text>
        </Pressable>
      </View>
      <ScrollView
        key={flow.receipt ? 'receipt' : 'form'}
        className="flex-1"
        keyboardShouldPersistTaps="handled"
      >
        <View className="gap-4 px-4 py-4">
          {flow.receipt ? (
            <BookingReceipt receipt={flow.receipt} onReset={flow.actions.reset} />
          ) : (
            <>
              {flow.technician && (
                <View className="gap-2">
                  <BookingNotice
                    message={`Ưu tiên ${flow.technician.name}. Nếu thợ bận hoặc không nhận lịch, HomeCare sẽ tìm người khác.`}
                  />
                  <BookingButton
                    variant="secondary"
                    label="Bỏ ưu tiên"
                    disabled={locked}
                    onPress={flow.actions.removePreference}
                  />
                </View>
              )}
              {flow.deviceId && (
                <View className="gap-2">
                  <BookingNotice
                    message={`Lịch này gắn với thiết bị ${deviceName ?? 'đã chọn'}.`}
                  />
                  <BookingButton
                    variant="secondary"
                    label="Không gắn thiết bị"
                    disabled={locked}
                    onPress={flow.actions.removeDevice}
                  />
                </View>
              )}
              <BookingServices flow={flow} locked={locked || addingAddress} />
              {flow.hasServiceOptions && (
                <>
                  <BookingSchedule
                    flow={flow}
                    locked={locked}
                    addingAddress={addingAddress}
                    onAddingAddress={setAddingAddress}
                  />
                  {!!flow.address && !!flow.scheduledStart && !addingAddress && (
                    <BookingTechnicians flow={flow} locked={locked} />
                  )}
                  <BookingSummary flow={flow} locked={locked} addingAddress={addingAddress} />
                </>
              )}
            </>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
