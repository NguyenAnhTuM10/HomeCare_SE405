/**
 * Biểu mẫu thêm và sửa địa chỉ dịch vụ (HC-32) cho màn Đặt lịch và Hồ sơ.
 * Yêu cầu khách xác nhận ghim trước khi gửi địa chỉ.
 */
import { addressInputSchema, type AddressView } from '@homecare/shared';
import {
  Accuracy,
  getCurrentPositionAsync,
  requestForegroundPermissionsAsync,
} from 'expo-location';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { BookingButton, BookingField, BookingNotice } from '../booking/booking-controls';
import { bookingError } from '../booking/use-booking-flow';
import type { Point } from '../tracking/map';
import { createAddress, listAddresses, updateAddress } from './address-api';
import {
  invalidateAddressPin,
  missingAddressParts,
  pinBlockReason,
  type PinStatus,
} from './address-rules';
import { MapPicker } from './MapPicker';

const addressFields = [
  { name: 'label', label: 'Tên gợi nhớ', placeholder: 'Nhà riêng' },
  { name: 'line1', label: 'Số nhà, tên đường', placeholder: '12 Nguyễn Du' },
  { name: 'ward', label: 'Phường/xã (không bắt buộc)', placeholder: 'Bến Nghé' },
  { name: 'district', label: 'Quận/huyện', placeholder: 'Quận 1' },
  { name: 'city', label: 'Tỉnh/thành phố', placeholder: 'TP. Hồ Chí Minh' },
] as const;

const emptyAddress = { label: '', line1: '', ward: '', district: '', city: '' };
const cityCenter = { lat: 10.7769, lng: 106.7009 };
const houseZoom = 17;

export function AddressForm({
  initial,
  onSaved,
  onCancel,
  disabled,
}: {
  initial?: AddressView;
  onSaved: (saved: AddressView) => void;
  onCancel: () => void;
  disabled: boolean;
}) {
  const [address, setAddress] = useState(
    initial
      ? {
          label: initial.label,
          line1: initial.line1,
          ward: initial.ward ?? '',
          district: initial.district,
          city: initial.city,
        }
      : emptyAddress,
  );
  const [center, setCenter] = useState<Point>(
    initial ? { lat: initial.lat, lng: initial.lng } : cityCenter,
  );
  const [pinStatus, setPinStatus] = useState<PinStatus>(initial ? 'confirmed' : 'unconfirmed');
  const [zoom, setZoom] = useState(initial ? houseZoom : 13);
  // Thêm mới thì khách phải tự đặt ghim một lần; điểm mở đầu chỉ là chỗ để bắt đầu tìm.
  const [placed, setPlaced] = useState(!!initial);
  const [pending, setPending] = useState<'location' | 'save'>();
  const [error, setError] = useState<string>();
  const [locationNotice, setLocationNotice] = useState<string>();
  // Ref chặn lần bấm thứ hai trước khi React kịp cập nhật trạng thái khóa.
  const active = useRef(false);
  const hasMapInteraction = useRef(false);
  const locked = disabled || !!pending;
  const missing = missingAddressParts(address, pinStatus);
  const pinBlocked = pinBlockReason(placed, zoom);

  useEffect(() => {
    if (initial) return;
    let mounted = true;
    // Địa chỉ mặc định về chậm không được dời ghim mà khách đang chọn hoặc đã xác nhận.
    void listAddresses()
      .then((addresses) => {
        const saved = addresses.find((item) => item.isDefault);
        if (mounted && saved && !hasMapInteraction.current) {
          setCenter({ lat: saved.lat, lng: saved.lng });
        }
      })
      .catch(() => {
        // Tâm TP.HCM vẫn cho phép chọn địa chỉ khi không đọc được sổ địa chỉ.
      });
    return () => {
      mounted = false;
    };
  }, [initial]);

  const markMapInteraction = useCallback(() => {
    hasMapInteraction.current = true;
  }, []);

  const selectPoint = useCallback(
    (point: Point) => {
      markMapInteraction();
      setCenter(point);
      setPlaced(true);
      setPinStatus((current) => invalidateAddressPin(current));
    },
    [markMapInteraction],
  );

  async function locate() {
    if (disabled || active.current) return;
    active.current = true;
    setPending('location');
    setLocationNotice(undefined);
    try {
      // Chỉ hỏi quyền từ nút này để khách có thể đặt ghim bằng tay ngay khi mở form.
      const permission = await requestForegroundPermissionsAsync();
      if (!permission.granted) {
        setLocationNotice('Chưa cấp quyền vị trí. Bạn vẫn có thể chọn vị trí trên bản đồ.');
        return;
      }
      const { coords } = await getCurrentPositionAsync({ accuracy: Accuracy.High });
      selectPoint({ lat: coords.latitude, lng: coords.longitude });
      setZoom(houseZoom);
    } catch {
      setLocationNotice('Không lấy được vị trí. Bạn vẫn có thể chọn vị trí trên bản đồ.');
    } finally {
      active.current = false;
      setPending(undefined);
    }
  }

  async function save() {
    if (disabled || active.current || missing.length > 0) return;
    // Dùng cùng schema với server để kiểm tra dữ liệu ghim trước khi gửi địa chỉ.
    const result = addressInputSchema.safeParse({
      ...address,
      ward: address.ward.trim() || undefined,
      ...center,
    });
    if (!result.success) {
      setError('Vui lòng kiểm tra thông tin địa chỉ và vị trí ghim.');
      return;
    }
    active.current = true;
    setPending('save');
    setError(undefined);
    try {
      onSaved(
        initial ? await updateAddress(initial.id, result.data) : await createAddress(result.data),
      );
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
          onChangeText={(value) => {
            if (address[name] === value) return;
            setAddress((current) => ({ ...current, [name]: value }));
            setPinStatus((current) => invalidateAddressPin(current, name));
          }}
        />
      ))}
      <View className="gap-1">
        <Text className="font-semibold text-slate-900">Vị trí trên bản đồ</Text>
        <Text className="text-sm text-slate-600">
          Đặt ghim tại cổng hoặc lối vào để kỹ thuật viên tìm đúng nhà.
        </Text>
      </View>
      <BookingButton
        label="Dùng vị trí hiện tại"
        variant="secondary"
        busy={pending === 'location'}
        disabled={locked}
        onPress={() => void locate()}
      />
      {!!locationNotice && <BookingNotice message={locationNotice} />}
      <MapPicker
        center={center}
        zoom={zoom}
        disabled={locked}
        onInteraction={markMapInteraction}
        onZoom={setZoom}
        onSelect={selectPoint}
      />
      {pinStatus === 'changed' && (
        <BookingNotice message="Địa chỉ đã đổi, hãy xác nhận lại vị trí ghim." />
      )}
      {pinStatus !== 'confirmed' && !!pinBlocked && (
        <Text accessibilityLiveRegion="polite" className="text-sm text-slate-600">
          {pinBlocked}
        </Text>
      )}
      <BookingButton
        label="Xác nhận vị trí ghim"
        variant="secondary"
        disabled={locked || !!pinBlocked || pinStatus === 'confirmed'}
        onPress={() => {
          markMapInteraction();
          setPinStatus('confirmed');
        }}
      />
      {pinStatus === 'confirmed' && <BookingNotice message="Đã xác nhận vị trí ghim." />}
      {missing.length > 0 && <BookingNotice message={`Còn thiếu: ${missing.join(', ')}.`} />}
      {disabled && <BookingNotice message="Vui lòng chờ thao tác hiện tại hoàn tất." />}
      {!!error && <BookingNotice message={error} error />}
      <BookingButton
        label="Lưu địa chỉ"
        busy={pending === 'save'}
        disabled={locked || missing.length > 0}
        onPress={() => void save()}
      />
      <BookingButton
        label={initial ? 'Hủy sửa địa chỉ' : 'Hủy thêm địa chỉ'}
        variant="secondary"
        disabled={locked}
        onPress={onCancel}
      />
    </View>
  );
}
