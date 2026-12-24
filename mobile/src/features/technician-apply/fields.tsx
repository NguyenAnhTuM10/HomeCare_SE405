/** Các trường hiển thị của đơn KTV theo spec §1, dùng điều khiển chung của HomeCare. */
import { Text, View, type TextInputProps } from 'react-native';
import { BookingChip } from '@/features/customer/booking/booking-controls';

export const TEXT_FIELDS = {
  fullName: { label: 'Họ và tên', autoComplete: 'name', maxLength: 100 },
  phone: { label: 'Số điện thoại', keyboardType: 'phone-pad', autoComplete: 'tel' },
  email: {
    label: 'Email',
    keyboardType: 'email-address',
    autoComplete: 'email',
    autoCapitalize: 'none',
    autoCorrect: false,
    maxLength: 254,
  },
  experienceYears: {
    label: 'Số năm kinh nghiệm',
    keyboardType: 'number-pad',
    maxLength: 2,
    placeholder: '0–60 năm',
  },
  certificates: { label: 'Chứng chỉ (không bắt buộc)', maxLength: 500, multiline: true },
  introduction: { label: 'Giới thiệu ngắn (không bắt buộc)', maxLength: 500, multiline: true },
} satisfies Record<string, TextInputProps & { label: string }>;

export function ApplicationChoices<T extends string>({
  label,
  options,
  selected,
  onToggle,
  disabled,
}: {
  label: string;
  options: readonly { label: string; value: T }[];
  selected: T[];
  onToggle: (value: T) => void;
  disabled: boolean;
}) {
  return (
    <View className="gap-2">
      <Text className="text-sm font-semibold text-slate-700">{label}</Text>
      <View className="flex-row flex-wrap gap-2">
        {options.map(({ label: title, value }) => (
          <View key={value} className="min-h-12 flex-row items-stretch">
            <BookingChip
              title={title}
              selected={selected.includes(value)}
              onPress={() => onToggle(value)}
              disabled={disabled}
            />
          </View>
        ))}
      </View>
    </View>
  );
}
