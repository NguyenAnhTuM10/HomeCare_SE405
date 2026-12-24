import type { DeviceInput, DeviceView, ReminderView, ServiceDomain } from '@homecare/shared';
import { router, useFocusEffect } from 'expo-router';
import {
  Activity,
  AirVent,
  ArrowLeft,
  CalendarClock,
  Check,
  ClipboardList,
  Droplets,
  Fan,
  Gauge,
  Home,
  Plus,
  Refrigerator,
  Search,
  Settings2,
  TrendingUp,
  X,
  Zap,
} from 'lucide-react-native';
import { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ApiError } from '@/lib/api-client';
import {
  createDevice,
  createReminder,
  listDevices,
  listReminders,
  updateDevice,
  updateReminder,
} from './device-api';
import { openTab } from '@/lib/navigation';

const DEVICE_TYPES = [
  'Máy lạnh',
  'Tủ lạnh',
  'Máy giặt',
  'Quạt',
  'Nồi cơm điện',
  'Bếp từ',
  'Tivi',
  'Máy lọc nước',
];

const TYPE_ICONS: Record<string, typeof Home> = {
  'Máy lạnh': AirVent,
  'Tủ lạnh': Refrigerator,
  'Máy giặt': Droplets,
  Quạt: Fan,
};

const toneStyles = {
  emerald: {
    icon: 'bg-emerald-100',
    iconColor: '#047857',
    bar: 'bg-emerald-500',
    border: 'border-emerald-300 bg-emerald-50',
  },
  sky: {
    icon: 'bg-sky-100',
    iconColor: '#0369a1',
    bar: 'bg-sky-500',
    border: 'border-sky-300 bg-sky-50',
  },
  amber: {
    icon: 'bg-amber-100',
    iconColor: '#b45309',
    bar: 'bg-amber-500',
    border: 'border-amber-300 bg-amber-50',
  },
  rose: {
    icon: 'bg-rose-100',
    iconColor: '#be123c',
    bar: 'bg-rose-500',
    border: 'border-rose-300 bg-rose-50',
  },
} as const;

type Tone = keyof typeof toneStyles;

const reminderStatusLabels = {
  pending: 'Cần làm',
  scheduled: 'Đã đặt lịch',
  done: 'Hoàn tất',
} as const;

const reminderStatusClasses = {
  pending: 'bg-amber-50 text-amber-700',
  scheduled: 'bg-sky-50 text-sky-700',
  done: 'bg-emerald-50 text-emerald-700',
} as const;

interface DeviceForm {
  name: string;
  type: string;
  room: string;
  brand: string;
  warrantyUntil: string;
}

interface ReminderForm {
  title: string;
  type: string;
  dueDate: string;
  note: string;
}

const emptyDeviceForm: DeviceForm = {
  name: '',
  type: DEVICE_TYPES[0]!,
  room: 'Phòng khách',
  brand: '',
  warrantyUntil: '',
};

function dateInDays(days: number) {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

function newReminderForm(): ReminderForm {
  return { title: 'Bảo trì định kỳ', type: 'Bảo trì', dueDate: dateInDays(7), note: '' };
}

function deviceFormFrom(device: DeviceView): DeviceForm {
  return {
    name: device.name,
    type: device.type,
    room: device.room,
    brand: device.brand === 'Chưa cập nhật' ? '' : device.brand,
    warrantyUntil: /^\d{4}-\d{2}-\d{2}$/.test(device.warranty) ? device.warranty : '',
  };
}

function errorMessage(cause: unknown) {
  return cause instanceof ApiError ? cause.message : 'Không thể kết nối máy chủ. Vui lòng thử lại.';
}

function formatDueDate(value: string) {
  if (!value) return 'Chưa đặt hạn';
  const dueDate = new Date(`${value}T00:00:00`);
  if (Number.isNaN(dueDate.getTime())) return value;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diffDays = Math.round((dueDate.getTime() - today.getTime()) / 86_400_000);
  if (diffDays === 0) return 'Hôm nay';
  if (diffDays === 1) return 'Ngày mai';
  if (diffDays > 1 && diffDays <= 7) return `Còn ${diffDays} ngày`;
  if (diffDays < 0) return `Quá hạn ${Math.abs(diffDays)} ngày`;
  return dueDate.toLocaleDateString('vi-VN');
}

function toneFor(device: DeviceView): Tone {
  const tone = device.tone as Tone;
  return toneStyles[tone] ? tone : 'emerald';
}

function Metric({ value, label }: { value: string | number; label: string }) {
  return (
    <View className="min-w-0 flex-1 rounded-2xl border border-slate-200 bg-white px-4 py-3">
      <Text numberOfLines={1} className="text-2xl font-bold text-slate-950">
        {value}
      </Text>
      <Text numberOfLines={1} className="text-xs text-slate-500">
        {label}
      </Text>
    </View>
  );
}

function DeviceCard({
  device,
  active,
  onSelect,
  onEdit,
}: {
  device: DeviceView;
  active: boolean;
  onSelect: () => void;
  onEdit: () => void;
}) {
  const tone = toneFor(device);
  const styles = toneStyles[tone];
  const Icon = TYPE_ICONS[device.type] ?? Home;

  return (
    <View
      className={`rounded-2xl border p-4 ${active ? styles.border : 'border-slate-200 bg-white'}`}
    >
      <Pressable accessibilityRole="button" onPress={onSelect} className="gap-3 active:opacity-80">
        <View className="flex-row items-start gap-3">
          <View className={`h-11 w-11 items-center justify-center rounded-2xl ${styles.icon}`}>
            <Icon size={20} color={styles.iconColor} />
          </View>
          <View className="min-w-0 flex-1">
            <Text className="text-xs font-bold uppercase tracking-wide text-slate-400">
              {device.type}
            </Text>
            <Text className="mt-1 font-bold text-slate-950">{device.name}</Text>
            <Text className="mt-1 text-sm text-slate-500">
              {device.brand} • {device.room}
            </Text>
          </View>
          {active && <Check size={20} color="#020617" />}
        </View>
        <View className="flex-row items-center justify-between gap-3">
          <Text className="text-sm font-semibold text-slate-600">{device.status}</Text>
          <Text className="font-bold text-slate-950">{device.health}%</Text>
        </View>
        <View className="h-2 overflow-hidden rounded-full bg-slate-200">
          <View
            className={`h-2 rounded-full ${styles.bar}`}
            style={{ width: `${device.health}%` }}
          />
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        onPress={onEdit}
        className="mt-4 h-10 flex-row items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white active:bg-slate-50"
      >
        <Settings2 size={16} color="#334155" />
        <Text className="text-sm font-bold text-slate-700">Cập nhật thông tin</Text>
      </Pressable>
    </View>
  );
}

function ReminderCard({
  reminder,
  busy,
  onSchedule,
  onComplete,
}: {
  reminder: ReminderView;
  busy: boolean;
  onSchedule: () => void;
  onComplete: () => void;
}) {
  return (
    <View className="gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
      <View className="flex-row items-start justify-between gap-3">
        <View className="min-w-0 flex-1">
          <Text className="text-xs font-bold uppercase tracking-wide text-slate-400">
            {reminder.deviceName} • {reminder.type}
          </Text>
          <Text className="mt-2 font-bold leading-6 text-slate-950">{reminder.title}</Text>
        </View>
        <View
          className={`shrink-0 rounded-full px-3 py-1 ${reminderStatusClasses[reminder.status]}`}
        >
          <Text className={`text-xs font-bold ${reminderStatusClasses[reminder.status]}`}>
            {reminderStatusLabels[reminder.status]}
          </Text>
        </View>
      </View>
      {!!reminder.note && <Text className="text-sm leading-5 text-slate-500">{reminder.note}</Text>}
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <Text
          className={`rounded-full px-3 py-1 text-sm font-semibold ${
            reminder.isOverdue ? 'bg-rose-50 text-rose-700' : 'bg-white text-slate-700'
          }`}
        >
          {formatDueDate(reminder.dueDate)}
        </Text>
        <View className="flex-row gap-2">
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: reminder.status !== 'pending' || busy }}
            disabled={reminder.status !== 'pending' || busy}
            onPress={onSchedule}
            className={`min-h-9 justify-center rounded-xl px-3 ${
              reminder.status === 'pending' ? 'bg-sky-600' : 'bg-slate-300'
            }`}
          >
            <Text className="text-xs font-bold text-white">Đặt lịch</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: reminder.status === 'done' || busy }}
            disabled={reminder.status === 'done' || busy}
            onPress={onComplete}
            className={`min-h-9 justify-center rounded-xl border border-slate-200 bg-white px-3 ${
              reminder.status === 'done' ? 'opacity-50' : 'active:bg-slate-50'
            }`}
          >
            <Text className="text-xs font-bold text-slate-700">Hoàn tất</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

function Field({
  label,
  value,
  onChangeText,
  placeholder,
  multiline = false,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  multiline?: boolean;
}) {
  return (
    <View className="gap-1">
      <Text className="text-xs font-bold uppercase tracking-wide text-slate-400">{label}</Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor="#94a3b8"
        multiline={multiline}
        className={`rounded-xl border border-slate-200 bg-slate-50 px-3 text-slate-950 ${
          multiline ? 'min-h-20 py-3' : 'h-11'
        }`}
      />
    </View>
  );
}

export default function DevicesScreen() {
  const [devices, setDevices] = useState<DeviceView[]>([]);
  const [reminders, setReminders] = useState<ReminderView[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [room, setRoom] = useState('Tất cả');
  const [keyword, setKeyword] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [sheet, setSheet] = useState<'device' | 'reminder' | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deviceForm, setDeviceForm] = useState<DeviceForm>(emptyDeviceForm);
  const [reminderForm, setReminderForm] = useState<ReminderForm>(newReminderForm);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [nextDevices, nextReminders] = await Promise.all([listDevices(), listReminders()]);
      setDevices(nextDevices);
      setReminders(nextReminders);
      setSelectedId((current) =>
        nextDevices.some((device) => device.id === current)
          ? current
          : (nextDevices[0]?.id ?? null),
      );
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const selectedDevice = devices.find((device) => device.id === selectedId) ?? devices[0] ?? null;
  const rooms = useMemo(
    () => ['Tất cả', ...Array.from(new Set(devices.map((device) => device.room).filter(Boolean)))],
    [devices],
  );
  const filteredDevices = useMemo(() => {
    const normalized = keyword.trim().toLowerCase();
    return devices.filter((device) => {
      const matchedRoom = room === 'Tất cả' || device.room === room;
      const matchedKeyword =
        !normalized ||
        `${device.name} ${device.type} ${device.brand} ${device.room}`
          .toLowerCase()
          .includes(normalized);
      return matchedRoom && matchedKeyword;
    });
  }, [devices, keyword, room]);
  const sortedReminders = useMemo(() => {
    const weight = { pending: 0, scheduled: 1, done: 2 } as const;
    return [...reminders].sort((a, b) => {
      const statusDiff = weight[a.status] - weight[b.status];
      if (statusDiff !== 0) return statusDiff;
      return a.dueDate.localeCompare(b.dueDate);
    });
  }, [reminders]);

  const averageHealth = devices.length
    ? Math.round(devices.reduce((total, device) => total + device.health, 0) / devices.length)
    : null;
  const needAttention = devices.filter((device) => device.health < 70).length;
  const maintenanceCost = reminders.filter((reminder) => reminder.status === 'done').length;

  function openAddDevice() {
    setEditingId(null);
    setDeviceForm(emptyDeviceForm);
    setSheet('device');
  }

  function openEditDevice(device: DeviceView) {
    setEditingId(device.id);
    setDeviceForm(deviceFormFrom(device));
    setSheet('device');
  }

  function closeSheet() {
    if (saving) return;
    setSheet(null);
  }

  async function saveDevice() {
    if (saving) return;
    if (!deviceForm.name.trim() || !deviceForm.brand.trim() || !deviceForm.room.trim()) {
      setError('Vui lòng nhập tên thiết bị, thương hiệu và phòng.');
      return;
    }
    const input: DeviceInput = {
      name: deviceForm.name.trim(),
      type: deviceForm.type,
      brand: deviceForm.brand.trim(),
      room: deviceForm.room.trim(),
      ...(deviceForm.warrantyUntil.trim()
        ? { warrantyUntil: deviceForm.warrantyUntil.trim() }
        : {}),
    };
    setSaving(true);
    setError(null);
    try {
      const saved = editingId ? await updateDevice(editingId, input) : await createDevice(input);
      setDevices((current) =>
        editingId
          ? current.map((device) => (device.id === saved.id ? saved : device))
          : [saved, ...current],
      );
      setSelectedId(saved.id);
      setRoom('Tất cả');
      setSheet(null);
      setNotice(editingId ? `Đã cập nhật ${saved.name}.` : `Đã thêm thiết bị ${saved.name}.`);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  async function saveReminder() {
    if (saving || !selectedDevice) return;
    if (!reminderForm.title.trim() || !reminderForm.dueDate.trim()) {
      setError('Vui lòng nhập nội dung và ngày thực hiện.');
      return;
    }
    const domain: ServiceDomain = reminderForm.type.includes('Vệ sinh') ? 'CLEANING' : 'APPLIANCE';
    setSaving(true);
    setError(null);
    try {
      const saved = await createReminder({
        deviceId: selectedDevice.id,
        title: reminderForm.title.trim(),
        type: reminderForm.type,
        domain,
        dueDate: reminderForm.dueDate.trim(),
        ...(reminderForm.note.trim() ? { note: reminderForm.note.trim() } : {}),
      });
      setReminders((current) => [saved, ...current]);
      setReminderForm(newReminderForm());
      setSheet(null);
      setNotice(`Đã tạo nhắc việc cho ${selectedDevice.name}.`);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  async function completeReminder(reminder: ReminderView) {
    if (busyId) return;
    setBusyId(reminder.id);
    setError(null);
    try {
      await updateReminder(reminder.id, { status: 'done' });
      setNotice(`Đã hoàn tất nhắc việc: ${reminder.title}.`);
      await load();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusyId(null);
    }
  }

  function scheduleReminder(reminder: ReminderView) {
    openTab({
      pathname: '/customer/booking',
      params: {
        at: String(Date.now()),
        mode: 'maintenance',
        reminderId: reminder.id,
        deviceId: reminder.deviceId ?? '',
        deviceName: reminder.deviceName,
        service: reminder.title,
        domain: reminder.domain,
      },
    });
  }

  function scheduleDevice(device: DeviceView) {
    openTab({
      pathname: '/customer/booking',
      params: {
        at: String(Date.now()),
        mode: 'maintenance',
        deviceId: device.id,
        deviceName: device.name,
        service: `Bảo trì ${device.name}`,
        domain: 'APPLIANCE',
      },
    });
  }

  return (
    <SafeAreaView edges={['top', 'left', 'right']} className="flex-1 bg-slate-50">
      <View className="flex-row items-center gap-3 border-b border-slate-200 bg-white px-4 py-3">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Quay lại"
          onPress={() => router.back()}
          className="p-1"
        >
          <ArrowLeft size={22} color="#334155" />
        </Pressable>
        <View className="h-11 w-11 items-center justify-center rounded-2xl bg-emerald-100">
          <Home size={22} color="#047857" />
        </View>
        <View className="min-w-0 flex-1">
          <Text accessibilityRole="header" className="text-xl font-bold text-slate-950">
            Quản lý vật dụng
          </Text>
          <Text className="text-sm text-slate-500">Sức khỏe và lịch bảo trì</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Thêm thiết bị"
          onPress={openAddDevice}
          className="h-10 flex-row items-center gap-1.5 rounded-2xl bg-slate-950 px-3"
        >
          <Plus size={16} color="#ffffff" />
          <Text className="text-sm font-semibold text-white">Thêm</Text>
        </Pressable>
      </View>

      <ScrollView
        className="flex-1"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-4 px-4 py-4 pb-8"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void load();
            }}
          />
        }
      >
        {notice && (
          <Text
            accessibilityLiveRegion="polite"
            className="rounded-2xl bg-emerald-50 p-3 text-emerald-800"
          >
            {notice}
          </Text>
        )}
        {error && (
          <Text accessibilityRole="alert" className="rounded-2xl bg-rose-50 p-3 text-rose-800">
            {error}
          </Text>
        )}

        <View className="flex-row gap-2">
          <Metric value={devices.length} label="Thiết bị" />
          <Metric value={averageHealth === null ? '—' : `${averageHealth}%`} label="Sức khỏe TB" />
          <Metric value={needAttention} label="Cần chú ý" />
        </View>
        <Text className="text-xs text-slate-500">
          Sức khỏe là số ước tính theo ngày bảo trì, không phải đo trên máy.
        </Text>

        <View className="gap-4 rounded-3xl border border-slate-200 bg-white p-4">
          <View>
            <Text className="text-xl font-bold text-slate-950">Danh mục thiết bị</Text>
            <Text className="mt-1 text-sm text-slate-500">
              Quản lý theo phòng, loại thiết bị, tình trạng và bảo hành.
            </Text>
          </View>

          <View className="flex-row items-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-3">
            <Search size={18} color="#94a3b8" />
            <TextInput
              accessibilityLabel="Tìm thiết bị"
              value={keyword}
              onChangeText={setKeyword}
              placeholder="Tìm thiết bị"
              placeholderTextColor="#94a3b8"
              className="h-11 flex-1 text-slate-950"
            />
            {!!keyword && (
              <Pressable accessibilityRole="button" onPress={() => setKeyword('')} className="p-2">
                <X size={16} color="#64748b" />
              </Pressable>
            )}
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerClassName="gap-2"
          >
            {rooms.map((item) => (
              <Pressable
                key={item}
                accessibilityRole="button"
                accessibilityState={{ selected: room === item }}
                onPress={() => setRoom(item)}
                className={`min-h-10 justify-center rounded-2xl border px-4 ${
                  room === item ? 'border-slate-950 bg-slate-950' : 'border-slate-200 bg-white'
                }`}
              >
                <Text
                  className={`text-sm font-semibold ${room === item ? 'text-white' : 'text-slate-600'}`}
                >
                  {item}
                </Text>
              </Pressable>
            ))}
          </ScrollView>

          {loading ? (
            <ActivityIndicator accessibilityLabel="Đang tải thiết bị" />
          ) : filteredDevices.length === 0 ? (
            <View className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-6">
              <Text className="text-sm font-semibold text-slate-500">
                Chưa có thiết bị phù hợp. Hãy thêm thiết bị để bắt đầu.
              </Text>
            </View>
          ) : (
            <View className="gap-3">
              {filteredDevices.map((device) => (
                <DeviceCard
                  key={device.id}
                  device={device}
                  active={selectedDevice?.id === device.id}
                  onSelect={() => setSelectedId(device.id)}
                  onEdit={() => openEditDevice(device)}
                />
              ))}
            </View>
          )}
        </View>

        <View className="gap-3 rounded-3xl border border-slate-200 bg-white p-4">
          <View className="flex-row items-center gap-3">
            <View className="h-10 w-10 items-center justify-center rounded-2xl bg-slate-100">
              <Gauge size={20} color="#334155" />
            </View>
            <Text className="text-lg font-bold text-slate-950">Hiệu suất</Text>
          </View>
          <View className="flex-row items-center justify-between border-b border-slate-100 py-3">
            <View className="flex-row items-center gap-3">
              <Activity size={18} color="#94a3b8" />
              <Text className="text-sm font-semibold text-slate-600">Sức khỏe trung bình</Text>
            </View>
            <Text className="font-bold text-slate-950">
              {averageHealth === null ? '—' : `${averageHealth}%`}
            </Text>
          </View>
          <View className="flex-row items-center justify-between border-b border-slate-100 py-3">
            <View className="flex-row items-center gap-3">
              <Zap size={18} color="#94a3b8" />
              <Text className="text-sm font-semibold text-slate-600">Nhắc đã hoàn tất</Text>
            </View>
            <Text className="font-bold text-slate-950">{maintenanceCost}</Text>
          </View>
          <View className="flex-row items-center justify-between py-3">
            <View className="flex-row items-center gap-3">
              <TrendingUp size={18} color="#94a3b8" />
              <Text className="text-sm font-semibold text-slate-600">Thiết bị ổn định</Text>
            </View>
            <Text className="font-bold text-slate-950">
              {devices.length ? `${devices.length - needAttention}/${devices.length}` : '—'}
            </Text>
          </View>
        </View>

        {selectedDevice && (
          <View className="gap-4 rounded-3xl border border-slate-200 bg-white p-4">
            <View className="flex-row items-center gap-3">
              <View className="h-10 w-10 items-center justify-center rounded-2xl bg-sky-100">
                <CalendarClock size={20} color="#0369a1" />
              </View>
              <View className="min-w-0 flex-1">
                <Text className="text-lg font-bold text-slate-950">Đặt lịch cho thiết bị</Text>
                <Text className="text-sm text-slate-500">
                  Chuyển sang Booking để chọn thời gian và kỹ thuật viên.
                </Text>
              </View>
            </View>
            <View className="gap-1 rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <Text className="text-xs font-bold uppercase tracking-wide text-slate-400">
                Thiết bị đang chọn
              </Text>
              <Text className="mt-1 text-lg font-bold text-slate-950">{selectedDevice.name}</Text>
              <Text className="text-sm text-slate-600">
                {selectedDevice.type} • {selectedDevice.room} • {selectedDevice.brand}
              </Text>
              <View className="mt-3 flex-row gap-2">
                <View className="flex-1 rounded-2xl bg-white px-3 py-2">
                  <Text className="text-xs font-bold uppercase tracking-wide text-slate-400">
                    Sức khỏe
                  </Text>
                  <Text className="mt-1 font-bold text-slate-950">{selectedDevice.health}%</Text>
                </View>
                <View className="flex-1 rounded-2xl bg-white px-3 py-2">
                  <Text className="text-xs font-bold uppercase tracking-wide text-slate-400">
                    Lịch kế tiếp
                  </Text>
                  <Text numberOfLines={1} className="mt-1 font-bold text-slate-950">
                    {selectedDevice.nextService}
                  </Text>
                </View>
              </View>
            </View>
            <Pressable
              accessibilityRole="button"
              onPress={() => scheduleDevice(selectedDevice)}
              className="h-11 flex-row items-center justify-center gap-2 rounded-2xl bg-slate-950 active:bg-slate-800"
            >
              <CalendarClock size={18} color="#ffffff" />
              <Text className="text-sm font-bold text-white">Chọn lịch bảo trì</Text>
            </Pressable>
          </View>
        )}

        <View className="gap-4 rounded-3xl border border-slate-200 bg-white p-4">
          <View className="flex-row items-center justify-between gap-3">
            <View className="flex-row items-center gap-3">
              <View className="h-10 w-10 items-center justify-center rounded-2xl bg-slate-100">
                <CalendarClock size={20} color="#334155" />
              </View>
              <Text className="text-lg font-bold text-slate-950">Nhắc việc</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              disabled={!selectedDevice}
              onPress={() => {
                setReminderForm(newReminderForm());
                setSheet('reminder');
              }}
              className={`min-h-10 flex-row items-center gap-1.5 rounded-2xl px-3 ${
                selectedDevice ? 'bg-slate-950' : 'bg-slate-300'
              }`}
            >
              <Plus size={16} color="#ffffff" />
              <Text className="text-sm font-semibold text-white">Thêm</Text>
            </Pressable>
          </View>

          {sortedReminders.length === 0 ? (
            <View className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-5">
              <Text className="text-sm font-semibold text-slate-500">
                Chưa có nhắc việc cho tài khoản này.
              </Text>
            </View>
          ) : (
            <View className="gap-3">
              {sortedReminders.map((reminder) => (
                <ReminderCard
                  key={reminder.id}
                  reminder={reminder}
                  busy={busyId === reminder.id}
                  onSchedule={() => scheduleReminder(reminder)}
                  onComplete={() => void completeReminder(reminder)}
                />
              ))}
            </View>
          )}
        </View>

        <View className="gap-3 rounded-3xl border border-slate-200 bg-white p-4">
          <View className="flex-row items-center gap-3">
            <View className="h-10 w-10 items-center justify-center rounded-2xl bg-sky-100">
              <ClipboardList size={20} color="#0369a1" />
            </View>
            <View className="min-w-0 flex-1">
              <Text className="text-lg font-bold text-slate-950">Lịch sử chăm sóc</Text>
              <Text className="text-sm text-slate-500">
                Các lần bảo trì được ghi nhận khi nhắc việc hoàn tất.
              </Text>
            </View>
          </View>
          {sortedReminders.filter((reminder) => reminder.status === 'done').length === 0 ? (
            <Text className="text-sm text-slate-500">Chưa có lịch sử bảo trì.</Text>
          ) : (
            sortedReminders
              .filter((reminder) => reminder.status === 'done')
              .map((reminder) => (
                <View
                  key={reminder.id}
                  className="flex-row items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3"
                >
                  <View className="min-w-0 flex-1">
                    <Text className="font-bold text-slate-950">{reminder.title}</Text>
                    <Text className="text-sm text-slate-600">
                      {reminder.deviceName} •{' '}
                      {reminder.completedAt?.slice(0, 10) ?? reminder.dueDate}
                    </Text>
                  </View>
                  <Text className="rounded-full bg-emerald-50 px-3 py-1 text-sm font-semibold text-emerald-700">
                    Hoàn tất
                  </Text>
                </View>
              ))
          )}
        </View>
      </ScrollView>

      <Modal visible={sheet !== null} transparent animationType="slide" onRequestClose={closeSheet}>
        <View className="flex-1 justify-end bg-slate-950/40">
          <Pressable accessibilityLabel="Đóng" className="flex-1" onPress={closeSheet} />
          <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
            <View className="max-h-[88%] rounded-t-3xl bg-white">
              <View className="flex-row items-start justify-between gap-4 border-b border-slate-100 p-5">
                <View className="min-w-0 flex-1">
                  <Text className="text-xl font-bold text-slate-950">
                    {sheet === 'device'
                      ? editingId
                        ? 'Cập nhật thiết bị'
                        : 'Thêm thiết bị'
                      : 'Tạo nhắc việc'}
                  </Text>
                  <Text className="mt-1 text-sm text-slate-500">
                    {sheet === 'device'
                      ? 'Thông tin thiết bị được lưu riêng cho tài khoản đang đăng nhập.'
                      : `Nhắc việc cho ${selectedDevice?.name ?? 'thiết bị đang chọn'}.`}
                  </Text>
                </View>
                <Pressable accessibilityRole="button" onPress={closeSheet} className="p-2">
                  <X size={22} color="#475569" />
                </Pressable>
              </View>

              <ScrollView contentContainerClassName="gap-4 p-5" keyboardShouldPersistTaps="handled">
                {sheet === 'device' ? (
                  <>
                    <Field
                      label="Tên thiết bị"
                      value={deviceForm.name}
                      onChangeText={(name) => setDeviceForm((form) => ({ ...form, name }))}
                      placeholder="Máy lạnh phòng ngủ"
                    />
                    <View className="gap-2">
                      <Text className="text-xs font-bold uppercase tracking-wide text-slate-400">
                        Loại thiết bị
                      </Text>
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerClassName="gap-2"
                      >
                        {DEVICE_TYPES.map((type) => (
                          <Pressable
                            key={type}
                            accessibilityRole="button"
                            accessibilityState={{ selected: deviceForm.type === type }}
                            onPress={() => setDeviceForm((form) => ({ ...form, type }))}
                            className={`min-h-10 justify-center rounded-xl border px-3 ${
                              deviceForm.type === type
                                ? 'border-slate-950 bg-slate-950'
                                : 'border-slate-200 bg-white'
                            }`}
                          >
                            <Text
                              className={`text-sm font-semibold ${
                                deviceForm.type === type ? 'text-white' : 'text-slate-600'
                              }`}
                            >
                              {type}
                            </Text>
                          </Pressable>
                        ))}
                      </ScrollView>
                    </View>
                    <Field
                      label="Phòng"
                      value={deviceForm.room}
                      onChangeText={(nextRoom) =>
                        setDeviceForm((form) => ({ ...form, room: nextRoom }))
                      }
                    />
                    <Field
                      label="Thương hiệu"
                      value={deviceForm.brand}
                      onChangeText={(brand) => setDeviceForm((form) => ({ ...form, brand }))}
                      placeholder="Daikin, Samsung..."
                    />
                    <Field
                      label="Bảo hành đến (YYYY-MM-DD)"
                      value={deviceForm.warrantyUntil}
                      onChangeText={(warrantyUntil) =>
                        setDeviceForm((form) => ({ ...form, warrantyUntil }))
                      }
                      placeholder="2027-06-30"
                    />
                  </>
                ) : (
                  <>
                    <Field
                      label="Nội dung"
                      value={reminderForm.title}
                      onChangeText={(title) => setReminderForm((form) => ({ ...form, title }))}
                    />
                    <View className="gap-2">
                      <Text className="text-xs font-bold uppercase tracking-wide text-slate-400">
                        Loại nhắc việc
                      </Text>
                      <View className="flex-row flex-wrap gap-2">
                        {['Bảo trì', 'Vệ sinh định kỳ', 'Kiểm tra kỹ thuật', 'Bảo hành'].map(
                          (type) => (
                            <Pressable
                              key={type}
                              accessibilityRole="button"
                              accessibilityState={{ selected: reminderForm.type === type }}
                              onPress={() => setReminderForm((form) => ({ ...form, type }))}
                              className={`min-h-10 justify-center rounded-xl border px-3 ${
                                reminderForm.type === type
                                  ? 'border-slate-950 bg-slate-950'
                                  : 'border-slate-200 bg-white'
                              }`}
                            >
                              <Text
                                className={`text-sm font-semibold ${
                                  reminderForm.type === type ? 'text-white' : 'text-slate-600'
                                }`}
                              >
                                {type}
                              </Text>
                            </Pressable>
                          ),
                        )}
                      </View>
                    </View>
                    <Field
                      label="Ngày thực hiện (YYYY-MM-DD)"
                      value={reminderForm.dueDate}
                      onChangeText={(dueDate) => setReminderForm((form) => ({ ...form, dueDate }))}
                    />
                    <Field
                      label="Ghi chú"
                      value={reminderForm.note}
                      onChangeText={(note) => setReminderForm((form) => ({ ...form, note }))}
                      placeholder="Ví dụ: máy kêu to, cần vệ sinh trước cuối tuần..."
                      multiline
                    />
                  </>
                )}

                <View className="flex-row justify-end gap-3 border-t border-slate-100 pt-4">
                  <Pressable
                    accessibilityRole="button"
                    onPress={closeSheet}
                    className="h-11 justify-center rounded-xl border border-slate-200 px-4"
                  >
                    <Text className="text-sm font-semibold text-slate-700">Hủy</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ disabled: saving }}
                    disabled={saving}
                    onPress={() => void (sheet === 'device' ? saveDevice() : saveReminder())}
                    className={`h-11 justify-center rounded-xl px-4 ${
                      saving ? 'bg-slate-400' : 'bg-slate-950'
                    }`}
                  >
                    <Text className="text-sm font-bold text-white">
                      {saving
                        ? 'Đang lưu...'
                        : sheet === 'device'
                          ? editingId
                            ? 'Cập nhật'
                            : 'Lưu thiết bị'
                          : 'Thêm nhắc việc'}
                    </Text>
                  </Pressable>
                </View>
              </ScrollView>
            </View>
          </KeyboardAvoidingView>
        </View>
      </Modal>
    </SafeAreaView>
  );
}
