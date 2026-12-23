/**
 * Biểu mẫu tạo và sửa hồ sơ máy từ màn Đồ cũ (spec mục 4.1, 5, 6.3).
 * Dùng lại bộ chụp/xem ảnh của app và chỉ gửi các trường thực sự đổi khi sửa.
 */
import {
  createResaleListingSchema,
  RESALE_CATEGORIES,
  RESALE_PHOTOS_MAX,
  RESALE_PHOTOS_MIN,
  updateResaleListingSchema,
  type DeviceView,
  type ResaleCategory,
  type ResaleListing,
  type UpdateResaleListingInput,
} from '@homecare/shared';
import { Camera, ClipboardList, FileText } from 'lucide-react-native';
import { useRef, useState, type ComponentType } from 'react';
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
import { categoryLabels, requiresReinspection } from './listing-state';
import {
  createListing,
  listingPhotoSource,
  resaleError,
  updateListing,
  uploadListingPhoto,
} from './resale-api';
import { ResaleScreen } from './resale-screen';

type Photo = { uri: string; headers?: Record<string, string>; key?: string };

export type ListingPhotoTools = {
  Capture: ComponentType<{ title: string; close: (uri?: string) => void }>;
  Photos: ComponentType<{ sources: Photo[]; remove?: (index: number) => void }>;
  photoForm: (uri: string, name: string) => Promise<FormData>;
};

const invalidForm = 'Kiểm tra loại máy, hãng, model, năm mua, ngày bảo hành và số ảnh (1–6 ảnh).';

export function ListingForm({
  listing,
  onSaved,
  onBack,
  tools,
}: {
  listing?: ResaleListing;
  onSaved: (listing: ResaleListing) => void;
  onBack: () => void;
  tools: ListingPhotoTools;
}) {
  const { Capture, Photos, photoForm } = tools;
  const [category, setCategory] = useState<ResaleCategory | undefined>(listing?.category);
  const [brand, setBrand] = useState(listing?.brand ?? '');
  const [model, setModel] = useState(listing?.model ?? '');
  const [year, setYear] = useState(listing?.purchaseYear?.toString() ?? '');
  const [warranty, setWarranty] = useState(listing?.warrantyUntil ?? '');
  const [hasInvoice, setHasInvoice] = useState(listing?.hasInvoice ?? false);
  const [photos, setPhotos] = useState<Photo[]>(
    () =>
      listing?.photos.map((id, index) => ({
        ...listingPhotoSource(listing.id, id),
        key: listing.photoKeys[index],
      })) ?? [],
  );
  const [camera, setCamera] = useState(false);
  const [devicePicker, setDevicePicker] = useState<{ data?: DeviceView[]; error?: string }>();
  const [confirmation, setConfirmation] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const uploaded = useRef(new Map<string, string>());

  async function loadDevices() {
    setDevicePicker({});
    try {
      const devices = await listDevices();
      setDevicePicker({
        data: devices.filter(
          (device) =>
            device.type === categoryLabels.WASHER || device.type === categoryLabels.FRIDGE,
        ),
      });
    } catch (cause) {
      setDevicePicker({ error: resaleError(cause) });
    }
  }

  // Mục 4.1: dùng model đã khai trong thiết bị; tên giúp nhận diện máy trước khi chọn.
  function prefillDevice(device: DeviceView) {
    setCategory(device.type === categoryLabels.WASHER ? 'WASHER' : 'FRIDGE');
    setBrand(device.brand === 'Chưa cập nhật' ? '' : device.brand);
    setModel(device.model ?? '');
    setWarranty(/^\d{4}-\d{2}-\d{2}$/.test(device.warranty) ? device.warranty : '');
    setDevicePicker(undefined);
  }

  async function save(confirmed = false) {
    if (sending.current) return;
    setError('');
    const fields = {
      category,
      brand,
      model,
      purchaseYear: year.trim() ? Number(year.trim()) : undefined,
      warrantyUntil: warranty.trim() || undefined,
      hasInvoice,
    };
    // Mục 4.1: kiểm hợp đồng trước khi gửi ảnh; khóa tạm chỉ dùng để so giới hạn số ảnh.
    const parsed = createResaleListingSchema.safeParse({
      ...fields,
      photoKeys: photos.map((photo, index) => photo.key ?? String(index)),
    });
    if (!parsed.success) {
      setConfirmation(false);
      setError(invalidForm);
      return;
    }

    const { photoKeys, ...valid } = parsed.data;
    const change: UpdateResaleListingInput = {};
    if (listing) {
      if (valid.category !== listing.category) change.category = valid.category;
      if (valid.brand !== listing.brand) change.brand = valid.brand;
      if (valid.model !== listing.model) change.model = valid.model;
      if ((valid.purchaseYear ?? null) !== listing.purchaseYear)
        change.purchaseYear = valid.purchaseYear ?? null;
      if ((valid.warrantyUntil ?? null) !== listing.warrantyUntil)
        change.warrantyUntil = valid.warrantyUntil ?? null;
      if (valid.hasInvoice !== listing.hasInvoice) change.hasInvoice = valid.hasInvoice;
      if (JSON.stringify(photoKeys) !== JSON.stringify(listing.photoKeys))
        change.photoKeys = photoKeys;
      if (!Object.keys(change).length) {
        onSaved(listing);
        return;
      }
      if (requiresReinspection(listing, change) && !confirmed) {
        setConfirmation(true);
        return;
      }
    }

    setConfirmation(false);
    sending.current = true;
    setBusy(true);
    try {
      // Giữ khóa ảnh đã tải nếu mạng gián đoạn, chỉ tải lại phần còn thiếu.
      const savedKeys: string[] = [];
      if (!listing || change.photoKeys) {
        for (const photo of photos) {
          let key = photo.key ?? uploaded.current.get(photo.uri);
          if (!key) {
            const result = await uploadListingPhoto(await photoForm(photo.uri, 'resale.jpg'));
            key = result.photoKey;
            uploaded.current.set(photo.uri, key);
          }
          savedKeys.push(key);
        }
      }
      if (listing && change.photoKeys) change.photoKeys = savedKeys;
      const saved = listing
        ? await updateListing(listing.id, updateResaleListingSchema.parse(change))
        : await createListing({ ...valid, photoKeys: savedKeys });
      onSaved(saved);
    } catch (cause) {
      setError(resaleError(cause));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  const locked = busy || confirmation;
  return (
    <ResaleScreen
      title={listing ? 'Sửa hồ sơ máy' : 'Tạo hồ sơ máy'}
      back={() => {
        if (!busy) onBack();
      }}
      footer={
        confirmation ? (
          <>
            <BookingNotice message="Sửa mục này thì phải kiểm định lại" />
            <BookingButton label="Xác nhận sửa" onPress={() => void save(true)} />
            <BookingButton
              label="Quay lại chỉnh sửa"
              variant="secondary"
              onPress={() => setConfirmation(false)}
            />
          </>
        ) : (
          <BookingButton
            label={error ? 'Thử lại' : listing ? 'Lưu hồ sơ' : 'Lưu và chọn lịch kiểm định'}
            busy={busy}
            disabled={photos.length < RESALE_PHOTOS_MIN}
            onPress={() => void save()}
          />
        )
      }
    >
      <BookingPanel title="Ảnh" icon={Camera}>
        <Text className="text-sm text-slate-500">
          {photos.length}/{RESALE_PHOTOS_MAX} ảnh máy · Tối thiểu {RESALE_PHOTOS_MIN} ảnh
        </Text>
        <Photos
          sources={photos}
          remove={
            locked
              ? undefined
              : (index) => {
                  setPhotos((current) => current.filter((_, i) => i !== index));
                  setError('');
                }
          }
        />
        {photos.length < RESALE_PHOTOS_MAX && (
          <BookingButton
            label="Chụp ảnh máy"
            variant="secondary"
            disabled={locked}
            onPress={() => setCamera(true)}
          />
        )}
      </BookingPanel>
      <BookingPanel title="Thông tin máy" icon={ClipboardList}>
        {!listing && (
          <BookingButton
            label={devicePicker ? 'Đóng danh sách thiết bị' : 'Lấy từ thiết bị của tôi'}
            variant="secondary"
            disabled={locked}
            onPress={() => (devicePicker ? setDevicePicker(undefined) : void loadDevices())}
          />
        )}
        {devicePicker?.error && (
          <>
            <BookingNotice message={devicePicker.error} error />
            <BookingButton
              label="Thử lại"
              variant="secondary"
              disabled={locked}
              onPress={() => void loadDevices()}
            />
          </>
        )}
        {devicePicker && !devicePicker.data && !devicePicker.error && (
          <BookingLoading label="Đang tải thiết bị…" />
        )}
        {devicePicker?.data?.length === 0 && (
          <Text className="text-sm text-slate-500">
            Bạn chưa lưu máy giặt hoặc tủ lạnh. Nhập thông tin máy bên dưới.
          </Text>
        )}
        {devicePicker?.data?.map((device) => (
          <BookingChoice
            key={device.id}
            title={device.name}
            detail={[device.type, device.brand, device.model].filter(Boolean).join(' · ')}
            selected={false}
            disabled={locked}
            onPress={() => prefillDevice(device)}
          />
        ))}
        <Text className="text-sm font-semibold text-slate-700">Loại máy</Text>
        <View className="flex-row flex-wrap gap-2">
          {RESALE_CATEGORIES.map((item) => (
            <BookingChip
              key={item}
              title={categoryLabels[item]}
              selected={category === item}
              disabled={locked}
              onPress={() => setCategory(item)}
            />
          ))}
        </View>
        <BookingField
          label="Hãng"
          value={brand}
          onChangeText={setBrand}
          maxLength={50}
          editable={!locked}
        />
        <BookingField
          label="Model"
          value={model}
          onChangeText={setModel}
          maxLength={100}
          editable={!locked}
        />
      </BookingPanel>
      <BookingPanel title="Giấy tờ" icon={FileText}>
        <BookingField
          label="Năm mua (không bắt buộc)"
          value={year}
          onChangeText={setYear}
          keyboardType="number-pad"
          maxLength={4}
          editable={!locked}
        />
        <BookingField
          label="Bảo hành đến (YYYY-MM-DD)"
          value={warranty}
          onChangeText={setWarranty}
          maxLength={10}
          editable={!locked}
        />
        <BookingChoice
          title="Có hóa đơn"
          selected={hasInvoice}
          multiple
          disabled={locked}
          onPress={() => setHasInvoice(!hasInvoice)}
        />
      </BookingPanel>
      {!!error && <BookingNotice message={error} error />}
      {camera && (
        <Capture
          title="Ảnh máy"
          close={(uri) => {
            setCamera(false);
            if (uri)
              setPhotos((current) => {
                if (
                  current.length >= RESALE_PHOTOS_MAX ||
                  current.some((photo) => photo.uri === uri)
                )
                  return current;
                return [...current, { uri }];
              });
          }}
        />
      )}
    </ResaleScreen>
  );
}
