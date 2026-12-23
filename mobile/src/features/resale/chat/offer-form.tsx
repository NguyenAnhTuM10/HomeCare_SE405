/**
 * Biểu mẫu trả giá (spec mục 6.9): ba mức giảm nhanh hoặc tự nhập, câu kèm tối đa 50 ký tự, luôn hiện mức thấp nhất.
 * Giữ nguyên khóa chống gửi trùng khi thử lại cùng nội dung; đổi giá hoặc câu kèm thì tạo khóa mới.
 */
import { minResaleOffer, RESALE_OFFER_NOTE_MAX } from '@homecare/shared';
import { randomUUID } from 'expo-crypto';
import { Tag } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import {
  BookingButton,
  BookingChip,
  BookingField,
  BookingNotice,
  BookingPanel,
} from '@/features/customer/booking/booking-controls';
import { resaleAmount } from '../listing-state';
import { createOffer } from './chat-api';
import { chatErrorMessage, offerInputError, quickOffers } from './chat-state';

export function OfferForm({
  listingId,
  askingPrice,
  onSent,
  onCancel,
}: {
  listingId: string;
  askingPrice: number;
  // Gửi xong thì mở khung chat của đề nghị.
  onSent: (threadId: string) => void;
  onCancel: () => void;
}) {
  const [price, setPrice] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const sending = useRef(false);
  const attempt = useRef<{ body: string; key: string } | null>(null);
  const inputError = offerInputError(price, askingPrice);

  async function submit() {
    if (sending.current || !price.trim() || inputError) return;
    const body = { amount: Number(price.trim()), message: note.trim() || undefined };
    const signature = listingId + JSON.stringify(body);
    // Cùng nội dung thì giữ khóa cũ để mạng chập chờn không tạo hai đề nghị.
    if (attempt.current?.body !== signature) {
      attempt.current = { body: signature, key: randomUUID() };
    }
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      const message = await createOffer(listingId, body, attempt.current.key);
      attempt.current = null;
      onSent(message.threadId);
    } catch (cause) {
      setError(chatErrorMessage(cause));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <BookingPanel title="Trả giá" icon={Tag}>
      <Text className="text-sm text-slate-500">
        Giá đăng {resaleAmount(askingPrice)}. Thấp nhất được trả{' '}
        {resaleAmount(minResaleOffer(askingPrice))}.
      </Text>
      <View className="flex-row flex-wrap gap-2">
        {quickOffers(askingPrice).map(({ percent, amount }) => (
          <BookingChip
            key={percent}
            title={'Giảm ' + percent + '% · ' + resaleAmount(amount)}
            selected={price === String(amount)}
            disabled={busy}
            onPress={() => setPrice(String(amount))}
          />
        ))}
      </View>
      <BookingField
        label="Giá của bạn (đ)"
        keyboardType="number-pad"
        placeholder="Tự nhập giá"
        editable={!busy}
        value={price}
        onChangeText={setPrice}
      />
      <BookingField
        label="Lời nhắn kèm (không bắt buộc)"
        maxLength={RESALE_OFFER_NOTE_MAX}
        editable={!busy}
        value={note}
        onChangeText={setNote}
      />
      {!!(inputError || error) && <BookingNotice message={inputError || error} error />}
      <BookingButton
        label="Gửi đề nghị"
        variant="confirm"
        busy={busy}
        disabled={!price.trim() || !!inputError}
        onPress={() => void submit()}
      />
      <BookingButton label="Hủy" variant="secondary" disabled={busy} onPress={onCancel} />
    </BookingPanel>
  );
}
