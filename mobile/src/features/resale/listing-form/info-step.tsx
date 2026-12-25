/**
 * Bước 2 của form đăng đồ cũ: loại máy, hãng, model, giấy tờ và mô tả (spec mục 4.1, 6.3).
 * Có thể điền sẵn từ thiết bị đã lưu của khách.
 */
import {
  isInspectedCategory,
  RESALE_CATEGORIES,
  RESALE_CONDITIONS,
  RESALE_DESCRIPTION_MAX,
  type DeviceView,
} from '@homecare/shared';
import { ClipboardList, FileText, MessageSquareText } from 'lucide-react-native';
import { useState } from 'react';
import { Text, View } from 'react-native';
import {
  BookingButton,
  BookingChip,
  BookingChoice,
  BookingField,
  BookingLoading,
  BookingNotice,
  BookingPanel,
} from '@/features/customer/booking/booking-controls';
import { listDevices } from '@/features/customer/devices/device-api';
import { categoryLabels } from '../listing-state';
import { resaleError } from '../resale-api';
import { FieldError } from './field-error';
import { conditionLabels } from './form-logic';
import type { ListingFormState } from './use-listing-form';
import { WarrantyField } from './warranty-field';

const brands = ['LG', 'Samsung', 'Panasonic', 'Electrolux', 'Toshiba', 'Aqua', 'Sharp', 'Hitachi'];

export function InfoStep({ form, isNew }: { form: ListingFormState; isNew: boolean }) {
  const { values, update, errors, busy } = form;
  return (
    <>
      <View onLayout={form.anchor('machine')}>
        <BookingPanel title="Thông tin món đồ" icon={ClipboardList}>
          {isNew && <DevicePicker form={form} />}
          <Text className="text-sm font-semibold text-slate-700">Nhóm đồ</Text>
          <View className="flex-row flex-wrap gap-2">
            {RESALE_CATEGORIES.map((item) => (
              <BookingChip
                key={item}
                title={categoryLabels[item]}
                selected={values.category === item}
                disabled={busy}
                onPress={() => update({ category: item })}
              />
            ))}
          </View>
          <FieldError message={errors.category} />
          {values.category && !isInspectedCategory(values.category) && (
            <>
              <BookingField
                label="Tên món đồ"
                placeholder="Ví dụ Sofa nỉ 2 chỗ"
                value={values.title ?? ''}
                onChangeText={(title) => update({ title })}
                maxLength={120}
                editable={!busy}
              />
              <FieldError message={errors.title} />
              <Text className="text-sm font-semibold text-slate-700">Tình trạng</Text>
              <View className="flex-row flex-wrap gap-2">
                {RESALE_CONDITIONS.map((condition) => (
                  <BookingChip
                    key={condition}
                    title={conditionLabels[condition]}
                    selected={values.condition === condition}
                    disabled={busy}
                    onPress={() => update({ condition })}
                  />
                ))}
              </View>
              <FieldError message={errors.condition} />
            </>
          )}
          <Text className="text-sm font-semibold text-slate-700">Hãng thường gặp</Text>
          <View className="flex-row flex-wrap gap-2">
            {brands.map((brand) => (
              <BookingChip
                key={brand}
                title={brand}
                selected={values.brand === brand}
                disabled={busy}
                onPress={() => update({ brand })}
              />
            ))}
          </View>
          <BookingField
            label="Hãng"
            placeholder="Chọn ở trên hoặc gõ tên hãng khác"
            value={values.brand}
            onChangeText={(brand) => update({ brand })}
            maxLength={50}
            editable={!busy}
          />
          <FieldError message={errors.brand} />
          <BookingField
            label="Model (bắt buộc)"
            placeholder="In trên tem sau hoặc trong cửa máy"
            value={values.model}
            onChangeText={(model) => update({ model })}
            maxLength={100}
            editable={!busy}
          />
          <FieldError message={errors.model} />
        </BookingPanel>
      </View>
      <View onLayout={form.anchor('papers')}>
        <BookingPanel title="Giấy tờ" icon={FileText}>
          <BookingField
            label="Năm mua (không bắt buộc)"
            value={values.year}
            onChangeText={(year) => update({ year })}
            keyboardType="number-pad"
            maxLength={4}
            editable={!busy}
          />
          <FieldError message={errors.year} />
          <WarrantyField form={form} />
          <BookingChoice
            title="Có hóa đơn"
            selected={values.hasInvoice}
            multiple
            disabled={busy}
            onPress={() => update({ hasInvoice: !values.hasInvoice })}
          />
        </BookingPanel>
      </View>
      <View onLayout={form.anchor('description')}>
        <BookingPanel title="Mô tả" icon={MessageSquareText}>
          <BookingField
            label="Mô tả (không bắt buộc)"
            placeholder="Tình trạng, lý do bán, phụ kiện kèm theo"
            value={values.description}
            onChangeText={(description) => update({ description })}
            multiline
            style={{ minHeight: 112, textAlignVertical: 'top' }}
            maxLength={RESALE_DESCRIPTION_MAX}
            editable={!busy}
          />
          <Text className="text-xs text-slate-600">
            {values.description.length}/{RESALE_DESCRIPTION_MAX} ký tự · Số điện thoại sẽ được ẩn
            với người mua
          </Text>
          <FieldError message={errors.description} />
        </BookingPanel>
      </View>
    </>
  );
}

// Mục 4.1: dùng model đã khai trong thiết bị; tên giúp nhận diện máy trước khi chọn.
function DevicePicker({ form }: { form: ListingFormState }) {
  const [picker, setPicker] = useState<{ data?: DeviceView[]; error?: string }>();

  async function load() {
    setPicker({});
    try {
      const devices = await listDevices();
      setPicker({
        data: devices.filter(
          (device) =>
            device.type === categoryLabels.WASHER || device.type === categoryLabels.FRIDGE,
        ),
      });
    } catch (cause) {
      setPicker({ error: resaleError(cause) });
    }
  }

  function prefill(device: DeviceView) {
    form.update({
      category: device.type === categoryLabels.WASHER ? 'WASHER' : 'FRIDGE',
      brand: device.brand === 'Chưa cập nhật' ? '' : device.brand,
      model: device.model ?? '',
      warrantyBase: /^\d{4}-\d{2}-\d{2}$/.test(device.warranty) ? device.warranty : '',
      warrantyChoice: null,
    });
    setPicker(undefined);
  }

  return (
    <>
      <BookingButton
        label={picker ? 'Đóng danh sách thiết bị' : 'Lấy từ thiết bị của tôi'}
        variant="secondary"
        disabled={form.busy}
        onPress={() => (picker ? setPicker(undefined) : void load())}
      />
      {picker?.error && (
        <>
          <BookingNotice message={picker.error} error />
          <BookingButton label="Thử lại" variant="secondary" onPress={() => void load()} />
        </>
      )}
      {picker && !picker.data && !picker.error && <BookingLoading label="Đang tải thiết bị…" />}
      {picker?.data?.length === 0 && (
        <Text className="text-sm text-slate-600">
          Bạn chưa lưu máy giặt hoặc tủ lạnh. Nhập thông tin máy bên dưới.
        </Text>
      )}
      {picker?.data?.map((device) => (
        <BookingChoice
          key={device.id}
          title={device.name}
          detail={[device.type, device.brand, device.model].filter(Boolean).join(' · ')}
          selected={false}
          onPress={() => prefill(device)}
        />
      ))}
    </>
  );
}
