/**
 * Màn quản lý sổ địa chỉ của khách (HC-32).
 * Tab Hồ sơ mở màn này và dùng chung AddressForm với luồng Đặt lịch.
 */
import type { AddressView } from '@homecare/shared';
import { useFocusEffect } from 'expo-router';
import { MapPin, Pencil, Plus } from 'lucide-react-native';
import { useCallback, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import {
  listAddresses,
  removeAddress,
  setDefaultAddress,
} from '@/features/customer/address/address-api';
import { AddressForm } from '@/features/customer/address/address-form';
import {
  BookingButton,
  BookingLoading,
  BookingNotice,
} from '@/features/customer/booking/booking-controls';
import { confirmDialog } from '@/features/customer/payment/confirm-dialog';
import { ApiError } from '@/lib/api-client';
import { ProfileScreen } from './profile-screen';

export default function AddressBookScreen() {
  const [addresses, setAddresses] = useState<AddressView[]>([]);
  const [form, setForm] = useState<{ initial?: AddressView }>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [pending, setPending] = useState(false);
  const active = useRef(false);
  const refreshId = useRef(0);
  const closeForm = useCallback(() => setForm(undefined), []);

  const reload = useCallback(async () => {
    // Chỉ nhận lần tải mới nhất để kết quả cũ không ghi đè địa chỉ mặc định sau thao tác.
    const id = ++refreshId.current;
    setLoading(true);
    setLoadError('');
    try {
      const data = await listAddresses();
      if (id === refreshId.current) setAddresses(data);
    } catch (cause) {
      if (id === refreshId.current) {
        setLoadError(cause instanceof ApiError ? cause.message : 'Không thể tải sổ địa chỉ.');
      }
    } finally {
      if (id === refreshId.current) setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );

  async function changeAddress(action: () => Promise<unknown>) {
    if (active.current) return;
    active.current = true;
    setPending(true);
    setActionError('');
    try {
      await action();
      await reload();
    } catch (cause) {
      setActionError(cause instanceof ApiError ? cause.message : 'Không thể cập nhật sổ địa chỉ.');
    } finally {
      active.current = false;
      setPending(false);
    }
  }

  function confirmRemoval(address: AddressView) {
    if (active.current) return;
    active.current = true;
    const release = () => {
      active.current = false;
    };
    confirmDialog(
      'Xóa địa chỉ?',
      `Bạn có muốn xóa địa chỉ “${address.label}” khỏi sổ địa chỉ?`,
      'Xóa',
      () => {
        release();
        void changeAddress(() => removeAddress(address.id));
      },
      release,
    );
  }

  if (form) {
    return (
      <ProfileScreen
        key="form"
        title={form.initial ? 'Sửa địa chỉ' : 'Thêm địa chỉ'}
        onBack={closeForm}
      >
        <View className="rounded-3xl border border-slate-200 bg-white p-4">
          <AddressForm
            initial={form.initial}
            disabled={pending}
            onCancel={closeForm}
            onSaved={() => {
              // Server có thể đổi địa chỉ mặc định nên luôn tải lại cả danh sách sau khi lưu.
              setForm((current) => (current === form ? undefined : current));
              setActionError('');
              void reload();
            }}
          />
        </View>
      </ProfileScreen>
    );
  }

  return (
    <ProfileScreen title="Địa chỉ sử dụng dịch vụ">
      {!!actionError && <BookingNotice message={actionError} error />}
      {pending && <BookingNotice message="Đang cập nhật sổ địa chỉ..." />}
      {loading ? (
        <BookingLoading label="Đang tải sổ địa chỉ..." />
      ) : loadError ? (
        <>
          <BookingNotice message={loadError} error />
          <BookingButton label="Thử lại" disabled={pending} onPress={() => void reload()} />
        </>
      ) : (
        <>
          {addresses.length === 0 && (
            <Text className="rounded-3xl border border-slate-200 bg-white p-4 text-slate-600">
              Bạn chưa có địa chỉ đã lưu.
            </Text>
          )}
          <Pressable
            accessibilityRole="button"
            disabled={pending}
            className="flex-row items-center justify-center gap-2 rounded-2xl bg-slate-950 p-3 disabled:opacity-50"
            onPress={() => setForm({})}
          >
            <Plus size={18} color="#ffffff" />
            <Text className="font-bold text-white">Thêm địa chỉ</Text>
          </Pressable>
          {addresses.map((address) => (
            <View
              key={address.id}
              className="gap-3 rounded-3xl border border-slate-200 bg-white p-4"
            >
              <View className="flex-row flex-wrap items-center gap-2">
                <MapPin size={18} color="#0e7490" />
                <Text className="font-bold text-slate-950">{address.label}</Text>
                {address.isDefault && (
                  <Text className="rounded-md bg-slate-950 px-2 py-1 text-xs font-bold text-white">
                    Mặc định
                  </Text>
                )}
              </View>
              <Text className="text-slate-600">
                {[address.line1, address.ward, address.district, address.city]
                  .filter(Boolean)
                  .join(', ')}
              </Text>
              <View className="flex-row flex-wrap items-center gap-x-4 border-t border-slate-100 pt-1">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Sửa địa chỉ ${address.label}`}
                  disabled={pending}
                  className="min-h-11 flex-row items-center gap-1 disabled:opacity-50"
                  onPress={() => setForm({ initial: address })}
                >
                  <Pencil size={14} color="#4338ca" />
                  <Text className="font-semibold text-indigo-700">Sửa</Text>
                </Pressable>
                {!address.isDefault && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Đặt địa chỉ ${address.label} làm mặc định`}
                    disabled={pending}
                    className="min-h-11 justify-center disabled:opacity-50"
                    onPress={() => void changeAddress(() => setDefaultAddress(address.id))}
                  >
                    <Text className="font-semibold text-indigo-700">Đặt làm mặc định</Text>
                  </Pressable>
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Xóa địa chỉ ${address.label}`}
                  disabled={pending}
                  className="min-h-11 justify-center disabled:opacity-50"
                  onPress={() => confirmRemoval(address)}
                >
                  <Text className="font-semibold text-rose-700">Xóa</Text>
                </Pressable>
              </View>
            </View>
          ))}
        </>
      )}
    </ProfileScreen>
  );
}
