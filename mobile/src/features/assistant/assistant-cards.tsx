import type {
  AssistantCard,
  AssistantServiceItem,
  BookingListItem,
  QuoteResponse,
} from '@homecare/shared';
import { router } from 'expo-router';
import { CalendarDays, ChevronRight, ClipboardList, ReceiptText } from 'lucide-react-native';
import { Pressable, Text, View } from 'react-native';
import { formatBookingAmount, formatBookingTime } from '../customer/booking/booking-draft';
import { statusLabels } from '../customer/schedule/schedule-state';
import { serviceRequestText } from './assistant-state';
import { CardFrame, QuoteLines } from './card-parts';
import { DraftCard } from './draft-card';
import type { useDraftActions } from './use-draft-actions';

type DraftActions = ReturnType<typeof useDraftActions>;

/**
 * Thẻ dưới câu trả lời của trợ lý. Số tiền, giờ và trạng thái lấy từ thẻ (server dựng từ kết quả công cụ),
 * không lấy từ chữ của model (assistant.md mục 4.1).
 */
export function AssistantCards({
  cards,
  now,
  drafts,
  asking,
  onAsk,
}: {
  cards: AssistantCard[];
  now: number;
  drafts: DraftActions;
  /** Đang chờ trợ lý trả lời: khóa các nút gửi thêm tin */
  asking: boolean;
  onAsk: (text: string) => void;
}) {
  return (
    <View className="w-full gap-2">
      {cards.map((card, index) => {
        switch (card.type) {
          case 'SERVICES':
            return <ServicesCard key={index} items={card.items} disabled={asking} onAsk={onAsk} />;
          case 'QUOTE':
            return <QuoteCard key={index} serviceTitle={card.serviceTitle} quote={card.quote} />;
          case 'BOOKINGS':
            return <BookingsCard key={index} items={card.items} />;
          case 'BOOKING_DRAFT':
            return (
              <DraftCard
                key={card.draft.id}
                draft={card.draft}
                view={drafts.viewOf(card.draft.id)}
                now={now}
                onSelectTime={(start) => void drafts.selectTime(card.draft, start)}
                onConfirm={() => void drafts.confirm(card.draft)}
              />
            );
          default:
            // Loại thẻ mới của server mà bản app này chưa biết: bỏ qua, chữ của trợ lý vẫn hiện.
            return null;
        }
      })}
    </View>
  );
}

function ServicesCard({
  items,
  disabled,
  onAsk,
}: {
  items: AssistantServiceItem[];
  disabled: boolean;
  onAsk: (text: string) => void;
}) {
  return (
    <CardFrame title="Dịch vụ phù hợp" icon={ClipboardList}>
      {items.length === 0 && (
        <Text className="text-sm text-slate-600">Không tìm thấy dịch vụ phù hợp.</Text>
      )}
      {items.map((item) => (
        <Pressable
          key={item.id}
          accessibilityRole="button"
          accessibilityHint="Gửi cho trợ lý yêu cầu đặt dịch vụ này"
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={() => onAsk(serviceRequestText(item))}
          className={`min-h-12 flex-row items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-3 py-3 ${disabled ? 'opacity-60' : ''}`}
        >
          <View className="flex-1 gap-1">
            <Text className="text-sm font-bold text-slate-950">{item.title}</Text>
            {!!item.subtitle && (
              <Text className="text-sm leading-5 text-slate-600">{item.subtitle}</Text>
            )}
            <Text className="text-sm font-semibold text-indigo-700">
              Từ {formatBookingAmount(item.basePrice)} · {item.durationMin} phút
              {item.responseLabel ? ` · ${item.responseLabel}` : ''}
            </Text>
          </View>
          <ChevronRight size={18} color="#64748b" />
        </Pressable>
      ))}
    </CardFrame>
  );
}

function QuoteCard({ serviceTitle, quote }: { serviceTitle: string; quote: QuoteResponse }) {
  return (
    <CardFrame title="Báo giá" icon={ReceiptText}>
      <Text className="font-semibold text-slate-800">{serviceTitle}</Text>
      <QuoteLines quote={quote} />
    </CardFrame>
  );
}

function BookingsCard({ items }: { items: BookingListItem[] }) {
  return (
    <CardFrame title="Lịch hẹn của bạn" icon={CalendarDays}>
      {items.length === 0 && (
        <Text className="text-sm text-slate-600">Không có lịch hẹn nào trong mục này.</Text>
      )}
      {items.map((booking) => (
        <Pressable
          key={booking.id}
          accessibilityRole="button"
          accessibilityHint="Mở chi tiết lịch hẹn"
          onPress={() =>
            router.navigate({ pathname: '/customer/schedule', params: { bookingId: booking.id } })
          }
          className="min-h-12 flex-row items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-3 py-3"
        >
          <View className="flex-1 gap-1">
            <Text className="text-sm font-bold text-slate-950">
              {booking.service.title} · {booking.code}
            </Text>
            <Text className="text-sm text-slate-600">
              {formatBookingTime(booking.scheduledStart)}
            </Text>
            <Text className="text-sm font-semibold text-indigo-700">
              {statusLabels[booking.status] ?? booking.status} ·{' '}
              {formatBookingAmount(booking.total)}
            </Text>
          </View>
          <ChevronRight size={18} color="#64748b" />
        </Pressable>
      ))}
    </CardFrame>
  );
}
