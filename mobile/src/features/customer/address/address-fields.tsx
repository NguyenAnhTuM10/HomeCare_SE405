/**
 * Các ô chữ của biểu mẫu địa chỉ (HC-32), kèm chip chọn nhanh tên gợi nhớ và quận TP.HCM (đợt 1, B2).
 * AddressForm gọi; chip chỉ là lối tắt, khách vẫn gõ tay được.
 */
import { ScrollView, View } from 'react-native';
import { BookingChip, BookingField } from '../booking/booking-controls';
import { districtChips, type AddressFields } from './address-rules';

const addressFields = [
  { name: 'label', label: 'Tên gợi nhớ', placeholder: 'Nhà riêng' },
  { name: 'line1', label: 'Số nhà, tên đường', placeholder: '12 Nguyễn Du' },
  { name: 'ward', label: 'Phường/xã (không bắt buộc)', placeholder: 'Bến Nghé' },
  { name: 'district', label: 'Quận/huyện', placeholder: 'Quận 1' },
  { name: 'city', label: 'Tỉnh/thành phố', placeholder: 'TP. Hồ Chí Minh' },
] as const;

const labelChips = ['Nhà', 'Công ty', 'Nhà bố mẹ'];

export function AddressFieldList({
  address,
  locked,
  onChange,
}: {
  address: AddressFields;
  locked: boolean;
  onChange: (name: keyof AddressFields, value: string) => void;
}) {
  const chips = districtChips(address.city, address.district);

  return addressFields.map(({ name, label, placeholder }) => (
    <View key={name} className="gap-2">
      <BookingField
        label={label}
        placeholder={placeholder}
        value={address[name]}
        editable={!locked}
        onChangeText={(value) => onChange(name, value)}
      />
      {name === 'label' && (
        <View className="flex-row flex-wrap gap-2">
          {labelChips.map((label) => (
            <BookingChip
              key={label}
              title={label}
              selected={address.label === label}
              disabled={locked}
              onPress={() => onChange('label', label)}
            />
          ))}
        </View>
      )}
      {name === 'district' && chips.length > 0 && (
        <ScrollView
          horizontal
          keyboardShouldPersistTaps="handled"
          contentContainerClassName="gap-2"
        >
          {chips.map((district) => (
            <BookingChip
              key={district}
              title={district}
              selected={address.district === district}
              disabled={locked}
              onPress={() => onChange('district', district)}
            />
          ))}
        </ScrollView>
      )}
    </View>
  ));
}
