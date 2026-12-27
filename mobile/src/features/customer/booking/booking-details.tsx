import { CalendarDays, Clock3, MapPin, UserRoundCheck } from 'lucide-react-native';
import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { AddressForm } from '../address/address-form';
import {
  BookingButton,
  BookingChip,
  BookingChoice,
  BookingLoading,
  BookingNotice,
  BookingPanel,
} from './booking-controls';
import {
  formatBookingAddress,
  formatBookingDay,
  getBookingDays,
  getBookingSlots,
  isBookableTime,
} from './booking-draft';
import type { useBookingFlow } from './use-booking-flow';
import type { useBookingSchedule } from './use-booking-schedule';

type ScheduleFlow = Omit<ReturnType<typeof useBookingSchedule>, 'refreshNow' | 'clearTime'>;
type BookingFlow = ReturnType<typeof useBookingFlow>;

export function BookingSchedule({
  flow,
  locked,
  addingAddress,
  onAddingAddress,
}: {
  flow: ScheduleFlow;
  locked: boolean;
  addingAddress: boolean;
  onAddingAddress: (adding: boolean) => void;
}) {
  const days = getBookingDays(flow.now);
  // Tính lại theo flow.now để khung giờ tự khóa khi thời gian trôi.
  const slots = flow.day ? getBookingSlots(flow.day, flow.now, flow.demo) : [];

  return (
    <BookingPanel title="Thời gian và địa chỉ" icon={CalendarDays}>
      {flow.demo && (
        <View className="gap-2">
          <BookingChip
            title="Ngay bây giờ"
            selected={!flow.day && !!flow.scheduledStart}
            onPress={flow.actions.selectNow}
            disabled={locked || addingAddress}
          />
          <Text className="text-sm leading-5 text-slate-600">
            Bản trình bày: đặt được ngay, thợ nhận việc là đi luôn.
          </Text>
        </View>
      )}
      <View className="gap-2">
        <Text className="font-semibold text-slate-700">Ngày hẹn</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View className="flex-row gap-2">
            {days.map((day) => (
              <BookingChip
                key={day}
                title={formatBookingDay(day)}
                selected={day === flow.day}
                onPress={() => flow.actions.selectDay(day)}
                disabled={locked || addingAddress}
              />
            ))}
          </View>
        </ScrollView>
        {!flow.demo && (
          <Text className="text-sm leading-5 text-slate-600">
            Đặt trước ít nhất 2 giờ và tối đa 30 ngày theo giờ Việt Nam.
          </Text>
        )}
      </View>
      {flow.day && (
        <View className="gap-2">
          <View className="flex-row items-center gap-2">
            <Clock3 size={16} color="#475569" />
            <Text className="font-semibold text-slate-700">Khung giờ</Text>
          </View>
          <View className="flex-row flex-wrap gap-2">
            {slots.map((slot) => (
              <BookingChip
                key={slot.startsAt}
                title={slot.time}
                selected={slot.startsAt === flow.scheduledStart}
                onPress={() => flow.actions.selectSlot(slot.startsAt)}
                disabled={locked || addingAddress || !slot.available}
              />
            ))}
          </View>
          {!slots.some((slot) => slot.available) && (
            <BookingNotice message="Ngày này đã hết giờ đặt. Vui lòng chọn ngày khác." />
          )}
        </View>
      )}
      {!!flow.scheduledStart && !isBookableTime(flow.scheduledStart, flow.now, flow.demo) && (
        <BookingNotice message="Khung giờ đã chọn không còn trong thời gian đặt lịch. Vui lòng chọn khung giờ khác." />
      )}
      {!!flow.scheduledStart && (
        <BookingAddresses
          flow={flow}
          locked={locked}
          adding={addingAddress}
          onAdding={onAddingAddress}
        />
      )}
    </BookingPanel>
  );
}

function BookingAddresses({
  flow,
  locked,
  adding,
  onAdding,
}: {
  flow: ScheduleFlow;
  locked: boolean;
  adding: boolean;
  onAdding: (adding: boolean) => void;
}) {
  const { data: addresses, error } = flow.addressList;
  // Giữ thông báo sau khi đóng form vì địa chỉ mới đã được chọn cho lịch này.
  const [savedAddressId, setSavedAddressId] = useState<string>();

  return (
    <View className="gap-3">
      <View className="flex-row items-center gap-2">
        <MapPin size={16} color="#475569" />
        <Text className="font-semibold text-slate-700">Địa chỉ</Text>
      </View>
      {error && (
        <>
          <BookingNotice message={error} error />
          <BookingButton
            label="Tải lại địa chỉ"
            variant="secondary"
            disabled={locked}
            onPress={flow.actions.retryAddresses}
          />
        </>
      )}
      {!addresses && !error && <BookingLoading label="Đang tải địa chỉ…" />}
      {addresses?.map((address) => (
        <BookingChoice
          key={address.id}
          title={address.label}
          detail={formatBookingAddress(address)}
          selected={address.id === flow.address?.id}
          onPress={() => flow.actions.selectAddress(address.id)}
          disabled={locked || adding}
        />
      ))}
      {addresses?.length === 0 && (
        <Text className="text-sm text-slate-600">Bạn chưa có địa chỉ đã lưu.</Text>
      )}
      {!!savedAddressId && savedAddressId === flow.address?.id && !adding && (
        <BookingNotice message="Đã lưu và chọn địa chỉ cho lịch này." />
      )}
      {!!addresses &&
        (adding ? (
          <AddressForm
            disabled={locked}
            onCancel={() => onAdding(false)}
            onSaved={(address) => {
              flow.actions.addAddress(address);
              setSavedAddressId(address.id);
              onAdding(false);
            }}
          />
        ) : (
          <BookingButton
            label="Thêm địa chỉ"
            variant="secondary"
            disabled={locked}
            onPress={() => onAdding(true)}
          />
        ))}
    </View>
  );
}

export function BookingTechnicians({ flow, locked }: { flow: BookingFlow; locked: boolean }) {
  const options = flow.technicianOptions;

  return (
    <BookingPanel title="Khung giờ phục vụ" icon={UserRoundCheck}>
      {!flow.technicianQueryKey && (
        <Text className="text-sm text-slate-600">
          Chọn khung giờ và địa chỉ để kiểm tra giờ phục vụ.
        </Text>
      )}
      {!!flow.technicianQueryKey && !options && <BookingLoading label="Đang kiểm tra khung giờ…" />}
      {options?.error && (
        <>
          <BookingNotice message={options.error} error />
          <BookingButton
            label="Kiểm tra lại"
            variant="secondary"
            disabled={locked}
            onPress={flow.actions.retryTechnicians}
          />
        </>
      )}
      {options?.data && !options.data.available && (
        <>
          <BookingNotice message="Không còn kỹ thuật viên phù hợp trong khung giờ này. Vui lòng chọn giờ hoặc địa chỉ khác." />
          <BookingButton
            label="Kiểm tra lại"
            variant="secondary"
            disabled={locked}
            onPress={flow.actions.retryTechnicians}
          />
        </>
      )}
      {options?.data?.available && (
        <BookingNotice message="Có kỹ thuật viên phù hợp trong khung giờ này." />
      )}
    </BookingPanel>
  );
}
