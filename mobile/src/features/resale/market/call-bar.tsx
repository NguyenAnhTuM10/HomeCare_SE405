/**
 * Thanh Gọi và Chat cố định ở đáy chi tiết tin (spec mục 4.2, 6.5).
 * Chỉ giữ số trong state của màn này; không lưu máy, không ghi log. Rời màn là mất.
 */
import type { ResaleMarketDetail } from '@homecare/shared';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { BookingButton, BookingNotice } from '@/features/customer/booking/booking-controls';
import { openThread } from '../chat/chat-api';
import { chatErrorMessage } from '../chat/chat-state';
import { revealPhone } from '../resale-api';
import { marketError, type MarketError } from './market-state';

export function CallBar({ listing }: { listing: ResaleMarketDetail }) {
  const [phone, setPhone] = useState<string>();
  const [error, setError] = useState<MarketError>();
  const [cannotDial, setCannotDial] = useState(false);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [chatError, setChatError] = useState('');
  const [opening, setOpening] = useState(false);
  const chatting = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // Mục 6.5: tin của mình không có số để gọi, chỉ có đường về màn quản lý.
  if (listing.isMine) {
    return (
      <BookingButton
        label="Quản lý tin"
        onPress={() =>
          router.push({ pathname: '/customer/resale/[id]', params: { id: listing.id } })
        }
      />
    );
  }

  // Số đã lấy thì bấm lại chỉ mở trình gọi, không gọi API lần nữa.
  async function call() {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(undefined);
    setCannotDial(false);
    try {
      const number = phone ?? (await revealPhone(listing.id));
      // Rời màn trong lúc chờ thì không tự bật trình gọi điện.
      if (!alive.current) return;
      setPhone(number);
      await Linking.openURL('tel:' + number.replace(/[^\d+]/g, '')).catch(() =>
        setCannotDial(true),
      );
    } catch (cause) {
      setError(marketError(cause));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  // Server trả lại đúng cuộc cũ nếu đã mở, nên bấm nhiều lần không tạo thêm.
  async function chat() {
    if (chatting.current) return;
    chatting.current = true;
    setOpening(true);
    setChatError('');
    try {
      const thread = await openThread(listing.id);
      if (!alive.current) return;
      router.push({ pathname: '/customer/resale/chat/[id]', params: { id: thread.id } });
    } catch (cause) {
      setChatError(chatErrorMessage(cause));
    } finally {
      chatting.current = false;
      setOpening(false);
    }
  }

  return (
    <>
      {!!chatError && <BookingNotice message={chatError} error />}
      {error && <BookingNotice message={error.message} error />}
      {cannotDial && (
        <BookingNotice message="Máy này không gọi được. Nhấn giữ số điện thoại để sao chép." />
      )}
      {error?.kind === 'gone' ? (
        <BookingButton
          label="Về trang đồ cũ"
          onPress={() => router.dismissTo('/customer/resale')}
        />
      ) : (
        <>
          <Text selectable className="text-center text-lg font-bold text-slate-950">
            {phone ?? listing.seller.phoneMasked}
          </Text>
          <View className="flex-row gap-2">
            <View className="flex-1">
              <BookingButton
                label="Gọi"
                busy={busy}
                disabled={error?.kind === 'limit'}
                onPress={() => void call()}
              />
            </View>
            <View className="flex-1">
              <BookingButton
                label="Chat"
                variant="secondary"
                busy={opening}
                onPress={() => void chat()}
              />
            </View>
          </View>
        </>
      )}
    </>
  );
}
