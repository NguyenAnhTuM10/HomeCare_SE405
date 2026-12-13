import {
  CalendarDays,
  Clock3,
  MapPin,
  Star,
  UserRoundCheck,
  UsersRound,
} from 'lucide-react-native';
import { ScrollView, Text, View } from 'react-native';
import { BookingAddressForm } from './booking-address-form';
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

type BookingFlow = ReturnType<typeof useBookingFlow>;

export function BookingSchedule({
  flow,
  locked,
  addingAddress,
  onAddingAddress,
}: {
  flow: BookingFlow;
  locked: boolean;
  addingAddress: boolean;
  onAddingAddress: (adding: boolean) => void;
}) {
  const days = getBookingDays(flow.now);
  // Tính lại theo flow.now để khung giờ tự khóa khi thời gian trôi.
  const slots = flow.day ? getBookingSlots(flow.day, flow.now) : [];

  return (
    <BookingPanel title="Thời gian và địa chỉ" icon={CalendarDays}>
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
        <Text className="text-sm leading-5 text-slate-600">
          Đặt trước ít nhất 2 giờ và tối đa 30 ngày theo giờ Việt Nam.
        </Text>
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
          {!!flow.scheduledStart && !isBookableTime(flow.scheduledStart, flow.now) && (
            <BookingNotice message="Khung giờ đã chọn không còn trong thời gian đặt lịch. Vui lòng chọn khung giờ khác." />
          )}
        </View>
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
  flow: BookingFlow;
  locked: boolean;
  adding: boolean;
  onAdding: (adding: boolean) => void;
}) {
  const { data: addresses, error } = flow.addressList;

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
      {!!addresses &&
        (adding ? (
          <BookingAddressForm
            disabled={locked}
            onCancel={() => onAdding(false)}
            onSaved={(address) => {
              flow.actions.addAddress(address);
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
    <BookingPanel title="Kỹ thuật viên phù hợp" icon={UserRoundCheck}>
      {!flow.technicianQueryKey && (
        <Text className="text-sm text-slate-600">
          Chọn khung giờ và địa chỉ để xem kỹ thuật viên.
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
      {options?.data && !options.data.availability.available && (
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
      {options?.data?.availability.available && (
        <>
          <BookingChoice
            title="Để HomeCare gán kỹ thuật viên"
            detail="HomeCare sẽ tìm người phù hợp với dịch vụ và khung giờ."
            icon={UsersRound}
            selected={!flow.technician}
            disabled={locked}
            onPress={() => flow.actions.changeTechnician()}
          />
          <Text className="text-sm leading-5 text-slate-600">
            Bạn có thể ưu tiên một kỹ thuật viên. HomeCare sẽ xác nhận sau khi điều phối.
          </Text>
          {options.data.technicians.map((technician) => (
            <BookingChoice
              key={technician.id}
              title={technician.name}
              detail={`${technician.specialty} · ${technician.rating.toLocaleString('vi-VN')} / 5 · ${technician.area}`}
              icon={Star}
              selected={technician.id === flow.technician?.id}
              disabled={locked}
              onPress={() => flow.actions.changeTechnician(technician.id)}
            />
          ))}
        </>
      )}
    </BookingPanel>
  );
}
