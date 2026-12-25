/**
 * Trạng thái và cách gửi của form đăng đồ cũ (spec mục 4.1, 5): đi 3 bước, kiểm lỗi từng ô, tải ảnh
 * rồi lưu. Giữ khóa ảnh đã tải để mạng đứt thì không tải trùng, và chặn bấm hai lần.
 */
import {
  createResaleListingSchema,
  updateResaleListingSchema,
  type ResaleListing,
} from '@homecare/shared';
import { useCallback, useRef, useState } from 'react';
import type { LayoutChangeEvent, ScrollViewInstance } from 'react-native';
import type { LocalPhoto } from '@/components/PhotoInput';
import { photoForm } from '@/features/technician/reports/report';
import { useHardwareBack } from '@/lib/use-hardware-back';
import { requiresReinspection } from '../listing-state';
import {
  createListing,
  listingPhotoSource,
  resaleError,
  updateListing,
  uploadListingPhoto,
} from '../resale-api';
import {
  declaredOf,
  emptyValues,
  fieldPanel,
  fieldStep,
  firstErrorStep,
  formErrors,
  listingChange,
  toFields,
  type FormErrors,
  type FormField,
  type FormValues,
} from './form-logic';

function valuesOf(listing?: ResaleListing): FormValues {
  if (!listing) return emptyValues;
  return {
    category: listing.category,
    title: declaredOf(listing).title ?? '',
    condition: declaredOf(listing).condition ?? undefined,
    brand: listing.brand,
    model: listing.model,
    year: listing.purchaseYear?.toString() ?? '',
    warrantyBase: listing.warrantyUntil ?? '',
    warrantyChoice: null,
    hasInvoice: listing.hasInvoice,
    description: listing.description ?? '',
  };
}

export function useListingForm({
  listing,
  onSaved,
  onBack,
}: {
  listing?: ResaleListing;
  onSaved: (listing: ResaleListing) => void;
  onBack: () => void;
}) {
  const [values, setValues] = useState(() => valuesOf(listing));
  const [photos, setPhotos] = useState<LocalPhoto[]>(
    () =>
      listing?.photos.map((id, index) => ({
        ...listingPhotoSource(listing.id, id),
        key: listing.photoKeys[index],
      })) ?? [],
  );
  const [step, setStep] = useState(0);
  // Chỉ hiện lỗi của những bước người dùng đã bấm đi tiếp hoặc lưu.
  const [checked, setChecked] = useState(-1);
  const [confirmation, setConfirmation] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const sending = useRef(false);
  const uploaded = useRef(new Map<string, string>());

  // Cuộn tới khối có lỗi đầu tiên; khối chưa vẽ xong thì cuộn lúc nó báo vị trí.
  const scroll = useRef<ScrollViewInstance>(null);
  const positions = useRef(new Map<string, number>());
  const pending = useRef<string | null>(null);
  const anchor = (name: string) => (event: LayoutChangeEvent) => {
    positions.current.set(name, event.nativeEvent.layout.y);
    if (pending.current !== name) return;
    pending.current = null;
    scroll.current?.scrollTo({ y: event.nativeEvent.layout.y, animated: true });
  };

  const all = formErrors(values, photos.length);
  const errors: FormErrors = {};
  for (const field of Object.keys(all) as FormField[])
    if (fieldStep[field] <= checked) errors[field] = all[field];

  function goTo(next: number) {
    positions.current.clear();
    setConfirmation(false);
    setStep(next);
  }

  function showError(target: number) {
    setChecked((current) => Math.max(current, target));
    const first = (Object.keys(all) as FormField[]).find((field) => fieldStep[field] === target)!;
    const panel = fieldPanel[first];
    if (target !== step) {
      pending.current = panel;
      goTo(target);
      return;
    }
    scroll.current?.scrollTo({ y: positions.current.get(panel) ?? 0, animated: true });
  }

  function next() {
    const invalid = firstErrorStep(all);
    if (invalid !== null && invalid <= step) showError(invalid);
    else goTo(step + 1);
  }

  const back = useCallback(() => {
    if (sending.current) return;
    if (step === 0) onBack();
    else goTo(step - 1);
  }, [step, onBack]);
  useHardwareBack(back);

  function update(patch: Partial<FormValues>) {
    setValues((current) => ({ ...current, ...patch }));
    setError('');
  }

  async function save(confirmed = false) {
    if (sending.current) return;
    setError('');
    const invalid = firstErrorStep(all);
    if (invalid !== null) {
      setConfirmation(false);
      showError(invalid);
      return;
    }
    // Mục 4.1: kiểm hợp đồng trước khi gửi ảnh; khóa tạm chỉ dùng để so giới hạn số ảnh.
    const parsed = createResaleListingSchema.safeParse({
      ...toFields(values),
      photoKeys: photos.map((photo, index) => photo.key ?? String(index)),
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Kiểm tra lại thông tin máy.');
      return;
    }

    const change = listing ? listingChange(listing, parsed.data) : {};
    if (listing) {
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
        : await createListing({ ...parsed.data, photoKeys: savedKeys });
      onSaved(saved);
    } catch (cause) {
      setError(resaleError(cause));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return {
    values,
    update,
    photos,
    setPhotos: (next: LocalPhoto[]) => {
      setPhotos(next);
      setError('');
    },
    step,
    next,
    back,
    errors,
    error,
    busy,
    picking,
    setPicking,
    confirmation,
    cancelConfirmation: () => setConfirmation(false),
    save,
    scroll,
    anchor,
  };
}

export type ListingFormState = ReturnType<typeof useListingForm>;
