/**
 * Ô bảo hành: chọn "Còn" hoặc "Hết"; còn thì chọn tháng, năm thay vì gõ ngày (spec mục 6.3).
 */
import { Text, View } from 'react-native';
import { BookingChip } from '@/features/customer/booking/booking-controls';
import { dayLabel } from '../listing-state';
import { FieldError } from './field-error';
import { initialWarranty, todayInVietnam, type WarrantyChoice } from './form-logic';
import type { ListingFormState } from './use-listing-form';

const months = Array.from({ length: 12 }, (_, index) => index + 1);

export function WarrantyField({ form }: { form: ListingFormState }) {
  const { warrantyBase, warrantyChoice } = form.values;
  const choice = warrantyChoice ?? initialWarranty(warrantyBase);
  const thisYear = Number(todayInVietnam().slice(0, 4));
  const years = Array.from({ length: 11 }, (_, index) => thisYear + index);
  // Ngày đã lưu có thể xa hơn khoảng gợi ý, vẫn phải thấy năm đó.
  if (choice.has && choice.year && !years.includes(choice.year)) years.push(choice.year);
  const set = (patch: Partial<WarrantyChoice>) =>
    form.update({ warrantyChoice: { ...choice, ...patch } });

  return (
    <View className="gap-3">
      <Text className="text-sm font-semibold text-slate-700">Bảo hành</Text>
      <View className="flex-row flex-wrap gap-2">
        {[true, false].map((has) => (
          <BookingChip
            key={String(has)}
            title={has ? 'Còn' : 'Hết'}
            selected={choice.has === has}
            disabled={form.busy}
            onPress={() => set({ has })}
          />
        ))}
      </View>
      {choice.has && (
        <>
          <Text className="text-sm text-slate-600">Hết bảo hành vào tháng</Text>
          <View className="flex-row flex-wrap gap-2">
            {months.map((month) => (
              <BookingChip
                key={month}
                title={'Th ' + month}
                selected={choice.month === month}
                disabled={form.busy}
                onPress={() => set({ month })}
              />
            ))}
          </View>
          <Text className="text-sm text-slate-600">Năm</Text>
          <View className="flex-row flex-wrap gap-2">
            {years.map((year) => (
              <BookingChip
                key={year}
                title={String(year)}
                selected={choice.year === year}
                disabled={form.busy}
                onPress={() => set({ year })}
              />
            ))}
          </View>
          {!warrantyChoice && !!warrantyBase && (
            <Text className="text-xs text-slate-600">Đang ghi: đến {dayLabel(warrantyBase)}</Text>
          )}
        </>
      )}
      <FieldError message={form.errors.warranty} />
    </View>
  );
}
