/** Số liệu bán hàng của tôi, dùng chung cho trang Tôi và trang Bán hàng. Phần nào chưa tải được thì để trống, không chặn cả trang. */
import { ServerEvent } from '@homecare/shared';
import { useResaleUnread } from '@/features/resale/chat/use-threads';
import { listListings } from '@/features/resale/resale-api';
import { useDirectThreads } from '@/features/social/use-threads';
import { useLoad } from '@/lib/query';
import { useRealtime } from '@/lib/realtime';
import { listSales } from '../orders/orders-api';
import { needsAction } from './sale-card';
import { getMyShop } from './shop-api';

export function useSeller() {
  const mine = useLoad('my-shop', getMyShop);
  const sales = useLoad('my-sales', listSales);
  const listings = useLoad('my-listings', listListings);
  const { threads } = useDirectThreads();
  const resaleUnread = useResaleUnread();
  useRealtime(ServerEvent.ORDER_UPDATED, sales.reload);

  const asked = (threads ?? []).filter((thread) => thread.shop?.isMine);
  return {
    mine,
    shop: mine.data?.shop ?? null,
    application: mine.data?.application ?? null,
    /** Đơn chờ giao hoặc chờ trả lời yêu cầu trả hàng, của cả đồ mới lẫn đồ cũ. */
    todo: sales.data?.filter(needsAction).length ?? 0,
    unread: resaleUnread + asked.reduce((sum, thread) => sum + thread.unread, 0),
    listings: listings.data,
    /** Tin đồ cũ người mua đang thấy; `undefined` khi chưa tải xong. */
    listed: listings.data?.filter((l) => l.status === 'PUBLISHED' && !l.suspended).length,
  };
}

/** Một câu tóm tắt việc đang chờ, để đặt cạnh lối vào Bán hàng. */
export function sellerLine({ todo, unread }: { todo: number; unread: number }) {
  const parts = [todo && `${todo} đơn cần xử lý`, unread && `${unread} tin chưa đọc`];
  return parts.filter(Boolean).join(' · ') || null;
}
