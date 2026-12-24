/**
 * Khung chat đồ cũ (spec mục 6.8, 11): ghim thẻ máy và giá, dòng thời gian, ô nhập ở đáy.
 * Cuộc chỉ đọc thì thay ô nhập bằng một câu nói rõ vì sao. Người mua mở được biểu mẫu trả giá khi tin còn hiện.
 */
import { RESALE_MESSAGE_MAX_LENGTH, type ResaleThread } from '@homecare/shared';
import { router } from 'expo-router';
import { ArrowLeft, Flag, Send, WashingMachine } from 'lucide-react-native';
import { useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AuthImage } from '@/components/AuthImage';
import {
  BookingButton,
  BookingLoading,
  BookingNotice,
} from '@/features/customer/booking/booking-controls';
import { resaleAmount } from '../listing-state';
import { listingPhotoSource } from '../resale-api';
import { offerStatusLabel, type TimelineItem } from './chat-state';
import { OfferCard } from './offer-card';
import { OfferForm } from './offer-form';
import { useResaleChat, type ResaleChat } from './use-chat';

export function ChatScreen({ id }: { id: string }) {
  const chat = useResaleChat(id);
  const { thread } = chat;
  const toList = () => router.dismissTo('/customer/resale/chats');

  return (
    <SafeAreaView className="flex-1 bg-slate-50">
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ChatHeader
          title={thread?.otherName ?? 'Chat'}
          back={() => (router.canGoBack() ? router.back() : toList())}
        />
        {chat.status === 'gone' ? (
          <View className="gap-3 p-4">
            <BookingNotice message={chat.error ?? 'Cuộc trò chuyện này không còn nữa.'} error />
            <BookingButton label="Về danh sách chat" onPress={toList} />
          </View>
        ) : !thread ? (
          <View className="gap-3 p-4">
            {chat.status === 'loading' ? (
              <BookingLoading label="Đang tải cuộc trò chuyện…" />
            ) : (
              <>
                <BookingNotice message={chat.error ?? 'Không tải được cuộc trò chuyện.'} error />
                <BookingButton label="Thử lại" onPress={chat.reload} />
              </>
            )}
          </View>
        ) : (
          <Conversation chat={chat} thread={thread} />
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

// Đầu trang dùng chung với danh sách chat.
export function ChatHeader({ title, back }: { title: string; back: () => void }) {
  return (
    <View className="flex-row items-center gap-3 border-b border-slate-200 bg-white px-4 py-3">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Quay lại"
        onPress={back}
        className="h-11 w-11 items-center justify-center rounded-2xl bg-indigo-100"
      >
        <ArrowLeft size={21} color="#4338ca" />
      </Pressable>
      <Text
        accessibilityRole="header"
        numberOfLines={1}
        className="flex-1 text-xl font-bold text-slate-950"
      >
        {title}
      </Text>
    </View>
  );
}

function Conversation({ chat, thread }: { chat: ResaleChat; thread: ResaleThread }) {
  const [offering, setOffering] = useState(false);
  const { listing } = thread;
  const askingPrice = listing.askingPrice;
  const open = thread.mode === 'OPEN';
  // Mục 6.9: chỉ người mua trả giá, khi tin còn hiện.
  const canOffer = open && thread.side === 'BUYER' && listing.available && askingPrice !== null;

  return (
    <>
      <PinnedListing thread={thread} />
      {!!chat.error && (
        <View className="gap-2 px-4 pt-3">
          <BookingNotice message={chat.error} error />
          <BookingButton label="Thử lại" variant="secondary" onPress={chat.reload} />
        </View>
      )}
      {chat.items.length === 0 ? (
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-center text-sm text-slate-500">Chưa có tin nhắn nào.</Text>
        </View>
      ) : (
        <FlatList
          inverted
          className="flex-1"
          contentContainerClassName="gap-3 p-4"
          keyboardShouldPersistTaps="handled"
          data={chat.items}
          keyExtractor={(item) => item.key}
          renderItem={({ item }) => <Row item={item} chat={chat} thread={thread} />}
          // Danh sách đảo ngược nên phần "footer" nằm trên cùng, chỗ tải tin cũ.
          ListFooterComponent={
            chat.loadingOlder ? (
              <BookingLoading label="Đang tải tin cũ…" />
            ) : chat.hasOlder ? (
              <BookingButton label="Xem tin cũ hơn" variant="secondary" onPress={chat.loadOlder} />
            ) : undefined
          }
        />
      )}
      {!open ? (
        <View className="border-t border-slate-200 bg-white p-4">
          <Text className="text-center text-sm text-slate-500">
            Chỉ xem lại được vì tin đang bị tạm treo hoặc một bên đã bị khóa.
          </Text>
        </View>
      ) : offering && canOffer ? (
        <ScrollView
          className="max-h-96 grow-0"
          contentContainerClassName="p-4"
          keyboardShouldPersistTaps="handled"
        >
          <OfferForm
            listingId={listing.id}
            askingPrice={askingPrice}
            onSent={() => {
              setOffering(false);
              chat.reload();
            }}
            onCancel={() => setOffering(false)}
          />
        </ScrollView>
      ) : (
        <View className="gap-2 border-t border-slate-200 bg-white p-3">
          {canOffer && (
            <BookingButton label="Trả giá" variant="secondary" onPress={() => setOffering(true)} />
          )}
          <Composer send={chat.send} />
        </View>
      )}
    </>
  );
}

// Thẻ máy ghim trên đầu khung chat; chỉ mở được chi tiết khi tin còn hiện.
function PinnedListing({ thread }: { thread: ResaleThread }) {
  const { listing, activeOffer } = thread;
  const name = listing.brand + ' ' + listing.model;

  return (
    <View className="border-b border-slate-200 bg-white px-4 py-3">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={'Xem tin ' + name}
        disabled={!listing.available}
        onPress={() =>
          router.push({ pathname: '/customer/resale/item/[id]', params: { id: listing.id } })
        }
        className="flex-row items-center gap-3"
      >
        {listing.photo ? (
          <AuthImage
            source={listingPhotoSource(listing.id, listing.photo)}
            className="h-14 w-14 rounded-2xl bg-slate-100"
          />
        ) : (
          <View className="h-14 w-14 items-center justify-center rounded-2xl bg-slate-100">
            <WashingMachine size={22} color="#334155" />
          </View>
        )}
        <View className="flex-1 gap-0.5">
          <Text numberOfLines={1} className="text-sm font-bold text-slate-950">
            {name}
          </Text>
          <Text className="text-sm font-bold text-slate-950">
            {listing.askingPrice === null ? 'Chưa có giá' : resaleAmount(listing.askingPrice)}
          </Text>
          {!listing.available && <Text className="text-xs text-slate-500">Tin đã ẩn</Text>}
          {!!activeOffer && (
            <Text className="text-xs text-slate-500">
              Đề nghị {resaleAmount(activeOffer.amount)} ·{' '}
              {offerStatusLabel(activeOffer.status, thread.side)}
            </Text>
          )}
        </View>
      </Pressable>
      {/* Mục 6.6: người mua báo được cả khi tin đã ẩn. Nút nằm ngoài vùng mở tin để bấm không mở chi tiết. */}
      {thread.side === 'BUYER' && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Báo cáo tin"
          onPress={() =>
            router.push({ pathname: '/customer/resale/report/[id]', params: { id: listing.id } })
          }
          className="-mb-2 mt-1 min-h-11 flex-row items-center gap-1 self-end px-2"
        >
          <Flag size={14} color="#475569" />
          <Text className="text-xs font-bold text-slate-600">Báo cáo tin</Text>
        </Pressable>
      )}
    </View>
  );
}

const clock = (value: string) =>
  new Date(value).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });

function Row({
  item,
  chat,
  thread,
}: {
  item: TimelineItem;
  chat: ResaleChat;
  thread: ResaleThread;
}) {
  if (item.kind === 'pending') {
    const { pending } = item;
    return (
      <View className="max-w-[85%] items-end gap-1 self-end">
        <View className="rounded-2xl bg-indigo-600 px-4 py-3">
          <Text className="text-base text-white">{pending.body}</Text>
        </View>
        {pending.state === 'sending' ? (
          <Text className="text-xs text-slate-500">Đang gửi…</Text>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={'Gửi lại tin ' + pending.body}
            onPress={() => chat.resend(pending.clientMessageId)}
            className="min-h-11 justify-center px-2"
          >
            <Text className="text-sm font-semibold text-rose-700">Gửi lỗi · Gửi lại</Text>
          </Pressable>
        )}
      </View>
    );
  }

  const { message } = item;
  const mine = message.senderSide === thread.side;
  const { offer } = message;
  return (
    <View className={'gap-1 ' + (mine ? 'items-end self-end' : 'items-start self-start')}>
      {offer ? (
        <View className="w-72 max-w-full">
          <OfferCard
            offer={offer}
            viewer={thread.side}
            busy={chat.answering === offer.id}
            onAnswer={(accepted) => chat.answer(offer.id, accepted)}
          />
        </View>
      ) : (
        <View
          className={
            'rounded-2xl px-4 py-3 ' + (mine ? 'bg-indigo-600' : 'border border-slate-200 bg-white')
          }
        >
          <Text className={'text-base ' + (mine ? 'text-white' : 'text-slate-950')}>
            {message.body}
          </Text>
        </View>
      )}
      <Text className="text-xs text-slate-500">{clock(message.createdAt)}</Text>
    </View>
  );
}

// Tin hiện ngay trong khung nên xóa ô nhập luôn; lỗi thì gửi lại từ chính tin đó.
function Composer({ send }: { send: (body: string) => void }) {
  const [body, setBody] = useState('');
  return (
    <View className="flex-row items-end gap-3">
      <TextInput
        accessibilityLabel="Tin nhắn"
        multiline
        maxLength={RESALE_MESSAGE_MAX_LENGTH}
        value={body}
        onChangeText={setBody}
        placeholder="Nhập tin nhắn…"
        placeholderTextColor="#64748b"
        className="max-h-32 min-h-12 flex-1 rounded-2xl bg-slate-100 px-4 py-3 text-base text-slate-950"
      />
      <Pressable
        accessibilityLabel="Gửi tin nhắn"
        accessibilityRole="button"
        disabled={!body.trim()}
        onPress={() => {
          send(body);
          setBody('');
        }}
        className="h-12 w-12 items-center justify-center rounded-full bg-indigo-600 disabled:opacity-50"
      >
        <Send size={20} color="#ffffff" />
      </Pressable>
    </View>
  );
}
