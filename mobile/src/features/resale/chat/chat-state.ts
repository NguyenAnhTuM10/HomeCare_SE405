/**
 * Luật thuần của chat và trả giá (spec mục 6.8, 6.9). Không import React hay API để test được bằng jest.
 */
import {
  minResaleOffer,
  RESALE_OFFER_QUICK_PERCENTS,
  type ResaleMessage,
  type ResaleOffer,
  type ResaleOfferUpdated,
  type ResaleSide,
  type ResaleThread,
} from '@homecare/shared';
import { resaleAmount } from '../listing-state';

export const quickQuestions = [
  'Máy còn không bạn?',
  'Mình qua xem lúc nào được?',
  'Máy dùng có lỗi gì không?',
] as const;

// Tin đang gửi hoặc gửi lỗi, chỉ có trên máy này cho tới khi server trả tin thật cùng `clientMessageId`.
export type PendingMessage = {
  clientMessageId: string;
  body: string;
  createdAt: string;
  state: 'sending' | 'failed';
};

export type TimelineItem =
  | { kind: 'message'; key: string; message: ResaleMessage }
  | { kind: 'pending'; key: string; pending: PendingMessage };

/**
 * Gộp tin từ REST và socket, mới nhất trước. Cùng `id` thì lấy bản mới tới (có thể vừa đổi `readAt` hay trạng thái đề
 * nghị). Thứ tự theo (createdAt, id) giảm dần như server, vì socket có thể tới lệch thứ tự.
 */
export function mergeMessages(
  current: ResaleMessage[],
  incoming: ResaleMessage[],
): ResaleMessage[] {
  const byId = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) {
    const known = byId.get(message.id)?.offer;
    byId.set(
      message.id,
      message.offer ? { ...message, offer: advanceOffer(known, message.offer) } : message,
    );
  }
  return [...byId.values()].sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id),
  );
}

// §6.9: socket và REST có thể tới lệch thứ tự, nên đề nghị chỉ đi tới: PENDING → bất kỳ, ACCEPTED → CLOSED.
function advanceOffer(current: ResaleOffer | null | undefined, incoming: ResaleOffer): ResaleOffer {
  if (current?.id !== incoming.id || current.status === incoming.status) return incoming;
  if (current.status === 'PENDING') return incoming;
  if (current.status === 'ACCEPTED' && incoming.status === 'CLOSED') return incoming;
  return current;
}

// §6.9: giữ cả trạng thái kết thúc khi thẻ của đề nghị chưa có trong trang tin nhắn.
export function rememberOffers(
  known: ReadonlyMap<string, ResaleOffer>,
  offers: readonly (ResaleOffer | null | undefined)[],
): ReadonlyMap<string, ResaleOffer> {
  let next: Map<string, ResaleOffer> | undefined;
  for (const offer of offers) {
    if (!offer) continue;
    const current = (next ?? known).get(offer.id);
    const latest = advanceOffer(current, offer);
    if (latest !== current) (next ??= new Map(known)).set(offer.id, latest);
  }
  return next ?? known;
}

export function withLatestOffers(
  messages: ResaleMessage[],
  known: ReadonlyMap<string, ResaleOffer>,
): ResaleMessage[] {
  return messages.map((message) => {
    const latest = message.offer && known.get(message.offer.id);
    return latest && latest !== message.offer ? { ...message, offer: latest } : message;
  });
}

// Đề nghị ghim trên đầu chat dùng cùng trạng thái theo id với thẻ trong dòng thời gian.
export function pinOffer(
  thread: ResaleThread | null,
  offer: ResaleOffer | null,
  known: ReadonlyMap<string, ResaleOffer>,
): ResaleThread | null {
  if (!thread) return null;
  const active = (candidate: ResaleOffer | null) => {
    if (!candidate) return null;
    const latest = known.get(candidate.id) ?? candidate;
    return latest.status === 'PENDING' || latest.status === 'ACCEPTED' ? latest : null;
  };
  const pinned = active(thread.activeOffer);
  const incoming = active(offer);
  const newer =
    incoming &&
    (!pinned ||
      (incoming.createdAt.localeCompare(pinned.createdAt) ||
        incoming.id.localeCompare(pinned.id)) >= 0);
  const activeOffer = newer ? incoming : pinned;
  return activeOffer === thread.activeOffer ? thread : { ...thread, activeOffer };
}

// Bỏ tin chờ đã có bản thật, kể cả khi socket báo tin về trước phản hồi REST.
export function settlePending(
  pending: PendingMessage[],
  messages: ResaleMessage[],
): PendingMessage[] {
  const arrived = new Set(messages.map((message) => message.clientMessageId));
  return pending.filter((item) => !arrived.has(item.clientMessageId));
}

// Dòng thời gian cho FlatList đảo ngược: tin chờ luôn nằm dưới cùng. `key` ổn định khi tin chờ thành tin thật.
export function timeline(messages: ResaleMessage[], pending: PendingMessage[]): TimelineItem[] {
  // Đảo ngược nên phần tử đầu nằm dưới cùng: tin chờ mới nhất trước, rồi tới tin đã có trên server.
  const waiting = settlePending(pending, messages).sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
  return [
    ...waiting.map((item) => ({
      kind: 'pending' as const,
      key: item.clientMessageId,
      pending: item,
    })),
    ...messages.map((message) => ({
      kind: 'message' as const,
      key: message.clientMessageId,
      message,
    })),
  ];
}

// Đổi trạng thái thẻ trả giá trong dòng thời gian khi có sự kiện `resale.offer_updated`.
export function applyOffer(messages: ResaleMessage[], offer: ResaleOffer): ResaleMessage[] {
  return messages.map((message) =>
    message.offer?.id === offer.id
      ? { ...message, offer: advanceOffer(message.offer, offer) }
      : message,
  );
}

// Danh sách chat: đưa cuộc vừa có tin lên đầu, tăng số chưa đọc nếu tin của bên kia và đang không mở cuộc đó.
export function bumpThread(
  threads: ResaleThread[],
  message: ResaleMessage,
  openThreadId?: string,
): ResaleThread[] {
  const found = threads.find((thread) => thread.id === message.threadId);
  if (!found) return threads;
  const unseen = message.senderSide !== found.side && found.id !== openThreadId;
  const next: ResaleThread = {
    ...found,
    lastMessage: {
      body: message.body,
      senderSide: message.senderSide,
      createdAt: message.createdAt,
    },
    unreadCount: found.unreadCount + (unseen ? 1 : 0),
  };
  return [next, ...threads.filter((thread) => thread !== found)];
}

// Các mức giảm 5, 10, 15%: làm tròn xuống nghìn đồng, không thấp hơn `minResaleOffer`, bỏ mức trùng hoặc bằng giá đăng.
export function quickOffers(askingPrice: number): { percent: number; amount: number }[] {
  const offers = new Map<number, number>();
  for (const percent of RESALE_OFFER_QUICK_PERCENTS) {
    const rounded = Math.floor((askingPrice * (100 - percent)) / 100_000) * 1000;
    const amount = Math.max(rounded, minResaleOffer(askingPrice));
    if (amount < askingPrice && !offers.has(amount)) offers.set(amount, percent);
  }
  return [...offers].map(([amount, percent]) => ({ percent, amount }));
}

// Lỗi của ô nhập giá để hiện tại chỗ; null khi gửi được. Để trống thì trả null và nút gửi vẫn khóa.
export function offerInputError(text: string, askingPrice: number): string | null {
  const value = text.trim();
  if (!value) return null;
  if (!/^\d+$/.test(value)) return 'Giá chỉ gồm chữ số';
  // Mục 6.9: từ mức thấp nhất tới dưới giá đăng, cùng khung với server.
  const min = minResaleOffer(askingPrice);
  if (Number(value) < min) return 'Giá thấp nhất được trả là ' + resaleAmount(min);
  if (Number(value) >= askingPrice) {
    return 'Giá đề nghị phải thấp hơn giá đăng ' + resaleAmount(askingPrice);
  }
  return null;
}

// "Đang chờ người bán", "Bạn chưa trả lời", "Người bán đồng ý"… theo người đang xem.
export function offerStatusLabel(status: ResaleOffer['status'], viewer: ResaleSide): string {
  const buyer = viewer === 'BUYER';
  if (status === 'PENDING') return buyer ? 'Đang chờ người bán' : 'Bạn chưa trả lời';
  if (status === 'ACCEPTED') return buyer ? 'Người bán đồng ý' : 'Bạn đã đồng ý';
  if (status === 'DECLINED') return buyer ? 'Người bán từ chối' : 'Bạn đã từ chối';
  return 'Đề nghị đã đóng';
}

const errorSentences: Record<string, string> = {
  RESALE_OFFER_TOO_LOW: 'Giá đề nghị nằm ngoài khoảng cho phép. Hãy xem lại giá đăng mới nhất.',
  RESALE_OFFER_LIMIT: 'Bạn đã trả giá đủ 3 lần cho tin này trong 24 giờ.',
  RESALE_OFFER_INVALID: 'Đề nghị trả giá không còn hiệu lực.',
  RESALE_OWN_LISTING: 'Đây là tin của chính bạn.',
  CHAT_READ_ONLY: 'Cuộc trò chuyện này chỉ còn xem lại được.',
  NOT_FOUND: 'Tin hoặc cuộc trò chuyện này không còn nữa.',
  RATE_LIMITED: 'Bạn thao tác quá nhanh, hãy đợi một lát rồi thử lại.',
};

// Câu báo lỗi theo `code`: RESALE_OFFER_TOO_LOW, RESALE_OFFER_LIMIT, RESALE_OFFER_INVALID, CHAT_READ_ONLY, NOT_FOUND…
export function chatErrorMessage(cause: unknown): string {
  // Nhận ApiError qua tên để không kéo api-client (mô-đun native) vào luật thuần.
  if (!(cause instanceof Error) || cause.name !== 'ApiError') {
    return 'Có lỗi xảy ra. Vui lòng thử lại.';
  }
  const code = 'code' in cause ? String(cause.code) : '';
  return errorSentences[code] ?? cause.message;
}

// Dòng xem trước ở danh sách chat; thẻ trả giá không có câu kèm thì ghi "Đề nghị giá".
export function previewText(thread: Pick<ResaleThread, 'lastMessage' | 'side'>): string {
  const last = thread.lastMessage;
  if (!last) return 'Chưa có tin nhắn';
  return (last.senderSide === thread.side ? 'Bạn: ' : '') + (last.body || 'Đề nghị giá');
}

export type { ResaleOfferUpdated };
