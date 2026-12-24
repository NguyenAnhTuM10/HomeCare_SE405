/**
 * Giữ các ô địa chỉ và tự điền theo bản đồ (đợt 1, B3) cho AddressForm.
 * Luật điền/đè nằm ở address-rules; hook chỉ lo gọi API và bỏ phản hồi của điểm cũ.
 */
import { useCallback, useRef, useState } from 'react';
import type { Point } from '../tracking/map';
import { reverseAddress } from './address-api';
import { applyAddressSuggestion, type AddressFields, type AutoFilled } from './address-rules';

const unknownPoint = { line1: null, ward: null, district: null, city: null };

export function useMapAutofill(initialAddress: AddressFields, editing: boolean) {
  const [address, setAddress] = useState(initialAddress);
  const [mapFilled, setMapFilled] = useState(false);
  // Bản mới nhất của các ô: phản hồi bản đồ về muộn phải so với chữ khách vừa gõ.
  const latest = useRef(initialAddress);
  const autoFilled = useRef<AutoFilled>({});
  const lookupSeq = useRef(0);
  // Chỉ đúng khi đã đọc được sổ địa chỉ và sổ đang rỗng.
  const noAddressYet = useRef(false);

  const writeAddress = useCallback((next: AddressFields) => {
    latest.current = next;
    setAddress(next);
  }, []);

  const changeField = useCallback(
    (name: keyof AddressFields, value: string) =>
      writeAddress({ ...latest.current, [name]: value }),
    [writeAddress],
  );

  const setHasNoAddress = useCallback((value: boolean) => {
    noAddressYet.current = value;
  }, []);

  // Tra bản đồ ngay khi đặt ghim, trước lúc khách xác nhận, nên điền không làm mất xác nhận.
  const fillFromMap = useCallback(
    async (point: Point) => {
      const seq = ++lookupSeq.current;
      setMapFilled(false);
      // Lỗi mạng không chặn việc nhập tay: coi như bản đồ không biết điểm này.
      const suggestion = await reverseAddress(point).catch(() => unknownPoint);
      if (seq !== lookupSeq.current) return;
      const result = applyAddressSuggestion(
        latest.current,
        autoFilled.current,
        suggestion,
        !editing && noAddressYet.current,
      );
      autoFilled.current = result.auto;
      writeAddress(result.address);
      setMapFilled(result.fromMap);
    },
    [editing, writeAddress],
  );

  return { address, mapFilled, changeField, fillFromMap, setHasNoAddress };
}
