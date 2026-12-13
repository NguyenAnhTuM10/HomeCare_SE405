import { addressInputSchema, type AddressView } from '@homecare/shared';
import {
  Accuracy,
  getCurrentPositionAsync,
  requestForegroundPermissionsAsync,
} from 'expo-location';
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { saveBookingAddress } from './booking-api';
import { BookingButton, BookingField, BookingNotice } from './booking-controls';
import { bookingError } from './use-booking-flow';

const addressFields = [
  { name: 'label', label: 'Tên gợi nhớ', placeholder: 'Nhà riêng' },
  { name: 'line1', label: 'Số nhà, tên đường', placeholder: '12 Nguyễn Du' },
  { name: 'ward', label: 'Phường/xã (không bắt buộc)', placeholder: 'Bến Nghé' },
  { name: 'district', label: 'Quận/huyện', placeholder: 'Quận 1' },
  { name: 'city', label: 'Tỉnh/thành phố', placeholder: 'TP. Hồ Chí Minh' },
] as const;

const emptyAddress = { label: '', line1: '', ward: '', district: '', city: '' };

export function BookingAddressForm({
  onSaved,
  onCancel,
  disabled,
}: {
  onSaved: (saved: AddressView) => void;
  onCancel: () => void;
  disabled: boolean;
}) {
  const [address, setAddress] = useState(emptyAddress);
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [showCoordinates, setShowCoordinates] = useState(false);
  const [pending, setPending] = useState<'location' | 'save'>();
  const [error, setError] = useState<string>();
  // Chặn bấm hai lần khi đang lấy vị trí hoặc đang lưu (state cập nhật chậm hơn lần chạm thứ hai).
  const active = useRef(false);
  const locked = disabled || !!pending;

  async function locate() {
    if (disabled || active.current) return;
    active.current = true;
    setPending('location');
    setError(undefined);
    try {
      // Địa chỉ cần tọa độ để điều phối. Không được cấp quyền hoặc lỗi GPS thì mở ô nhập tay,
      // khách vẫn đặt được lịch.
      const permission = await requestForegroundPermissionsAsync();
      if (!permission.granted) {
        setShowCoordinates(true);
        setError('Bạn có thể cấp quyền vị trí trong Cài đặt hoặc nhập tọa độ của địa chỉ.');
        return;
      }
      const position = await getCurrentPositionAsync({ accuracy: Accuracy.High });
      setLatitude(String(position.coords.latitude));
      setLongitude(String(position.coords.longitude));
      setShowCoordinates(true);
    } catch {
      setShowCoordinates(true);
      setError('Không lấy được vị trí. Hãy thử lại hoặc nhập tọa độ của địa chỉ.');
    } finally {
      active.current = false;
      setPending(undefined);
    }
  }

  async function save() {
    if (disabled || active.current) return;
    if (!latitude.trim() || !longitude.trim()) {
      setError('Dùng vị trí hiện tại hoặc nhập đủ vĩ độ và kinh độ.');
      return;
    }
    // Kiểm bằng đúng schema của server; đổi dấu phẩy thập phân (bàn phím tiếng Việt) thành dấu chấm.
    const result = addressInputSchema.safeParse({
      ...address,
      ward: address.ward.trim() || undefined,
      lat: Number(latitude.replace(',', '.')),
      lng: Number(longitude.replace(',', '.')),
    });
    if (!result.success) {
      setError(result.error.issues[0]?.message ?? 'Vui lòng kiểm tra địa chỉ.');
      return;
    }
    active.current = true;
    setPending('save');
    setError(undefined);
    try {
      onSaved(await saveBookingAddress(result.data));
    } catch (cause) {
      setError(bookingError(cause));
    } finally {
      active.current = false;
      setPending(undefined);
    }
  }

  return (
    <View className="gap-3">
      {addressFields.map(({ name, label, placeholder }) => (
        <BookingField
          key={name}
          label={label}
          placeholder={placeholder}
          value={address[name]}
          editable={!locked}
          onChangeText={(value) => setAddress((current) => ({ ...current, [name]: value }))}
        />
      ))}
      <BookingButton
        label="Dùng vị trí hiện tại"
        variant="secondary"
        busy={pending === 'location'}
        disabled={locked}
        onPress={() => void locate()}
      />
      {showCoordinates ? (
        <View className="gap-3">
          <BookingField
            label="Vĩ độ"
            value={latitude}
            editable={!locked}
            onChangeText={setLatitude}
          />
          <BookingField
            label="Kinh độ"
            value={longitude}
            editable={!locked}
            onChangeText={setLongitude}
          />
        </View>
      ) : (
        <BookingButton
          label="Nhập tọa độ"
          variant="secondary"
          disabled={locked}
          onPress={() => setShowCoordinates(true)}
        />
      )}
      {error && <BookingNotice message={error} error />}
      <BookingButton
        label="Lưu địa chỉ"
        busy={pending === 'save'}
        disabled={locked}
        onPress={() => void save()}
      />
      <BookingButton
        label="Hủy thêm địa chỉ"
        variant="secondary"
        disabled={locked}
        onPress={onCancel}
      />
    </View>
  );
}
