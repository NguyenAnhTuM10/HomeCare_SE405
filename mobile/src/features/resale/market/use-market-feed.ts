/**
 * Nguồn dữ liệu của trang mua: tải trang đầu, tải lại, tải thêm (spec mục 4.2).
 * Màn hình chỉ đọc trạng thái trả về, không tự gọi API.
 */
import type { ResaleMarketCard } from '@homecare/shared';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { listMarket, resaleError } from '../resale-api';
import {
  marketError,
  marketSearch,
  mergeMarketItems,
  type MarketError,
  type MarketFilters,
} from './market-state';

export type MarketFeed = {
  items: ResaleMarketCard[];
  // 'loading' chỉ dùng cho lần tải đầu của một bộ lọc; kéo để tải lại thì giữ danh sách cũ và bật `refreshing`.
  status: 'loading' | 'ready' | 'error';
  error: MarketError | null;
  refreshing: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  refresh: () => void;
  loadMore: () => void;
};

type FeedState = Pick<MarketFeed, 'items' | 'status' | 'error' | 'refreshing' | 'loadingMore'> & {
  search: string;
  cursor: string | null;
};

const blank = (search: string): FeedState => ({
  search,
  items: [],
  cursor: null,
  status: 'loading',
  error: null,
  refreshing: false,
  loadingMore: false,
});

// Ở trang danh sách, 429 là giới hạn chung của API chứ không phải hết lượt xem số.
function feedError(cause: unknown): MarketError {
  const error = marketError(cause);
  return error.kind === 'limit' ? { kind: 'other', message: resaleError(cause) } : error;
}

/**
 * Yêu cầu:
 * - Đổi bộ lọc thì bỏ phản hồi của bộ lọc cũ, kể cả khi nó về sau.
 * - `loadMore` gọi nhiều lần khi cuộn nhanh chỉ gửi một yêu cầu; lỗi tải thêm không xóa danh sách đang có.
 * - Quay lại màn thì tải lại ngầm, vì tin có thể vừa bị ẩn hoặc hết hạn.
 */
export function useMarketFeed(filters: MarketFilters): MarketFeed {
  const search = marketSearch(filters);
  const [state, setState] = useState(() => blank(search));
  // Mỗi lần tải lại tăng số vé; phản hồi mang vé cũ (bộ lọc cũ, màn đã rời) bị bỏ.
  const ticket = useRef(0);
  // Chặn bằng ref vì `onEndReached` bắn nhiều lần trước khi state kịp đổi.
  const busy = useRef(false);
  const shown = useRef(state);
  useEffect(() => {
    shown.current = state;
  }, [state]);

  const reload = useCallback(
    async (pulled: boolean) => {
      const current = ++ticket.current;
      busy.current = true;
      const previous = shown.current;
      const kept = previous.search === search && previous.status === 'ready';
      setState((value) =>
        value.search === search && value.status === 'ready'
          ? { ...value, refreshing: pulled, loadingMore: false }
          : blank(search),
      );
      try {
        let page = await listMarket(marketSearch(filters));
        let items = mergeMarketItems([], page.items);
        // Tải ngầm khi quay lại màn: lấy đủ số tin đang xem để danh sách không nhảy về trang đầu.
        const wanted = kept && !pulled ? previous.items.length : 0;
        while (items.length < wanted && page.nextCursor && current === ticket.current) {
          page = await listMarket(marketSearch(filters, page.nextCursor));
          items = mergeMarketItems(items, page.items);
        }
        if (current !== ticket.current) return;
        setState({ ...blank(search), items, cursor: page.nextCursor, status: 'ready' });
      } catch (cause) {
        if (current !== ticket.current) return;
        // Đã có danh sách thì giữ lại, chỉ báo lỗi.
        setState((value) => ({
          ...value,
          status: value.status === 'ready' ? 'ready' : 'error',
          error: feedError(cause),
          refreshing: false,
        }));
      }
      busy.current = false;
    },
    [filters, search],
  );

  useFocusEffect(
    useCallback(() => {
      void reload(false);
      return () => {
        ticket.current++;
      };
    }, [reload]),
  );

  const loadMore = useCallback(async () => {
    const { cursor } = shown.current;
    if (busy.current || !cursor || shown.current.search !== search) return;
    const current = ticket.current;
    busy.current = true;
    setState((value) => ({ ...value, loadingMore: true, error: null }));
    try {
      const page = await listMarket(marketSearch(filters, cursor));
      if (current !== ticket.current) return;
      setState((value) => ({
        ...value,
        items: mergeMarketItems(value.items, page.items),
        cursor: page.nextCursor,
        loadingMore: false,
      }));
    } catch (cause) {
      if (current !== ticket.current) return;
      setState((value) => ({ ...value, error: feedError(cause), loadingMore: false }));
    }
    busy.current = false;
  }, [filters, search]);

  // Khung hình đầu sau khi đổi bộ lọc chưa kịp xóa state cũ: không hiện tin của bộ lọc trước.
  const view = state.search === search ? state : blank(search);
  return {
    items: view.items,
    status: view.status,
    error: view.error,
    refreshing: view.refreshing,
    loadingMore: view.loadingMore,
    hasMore: !!view.cursor,
    refresh: () => void reload(true),
    loadMore: () => void loadMore(),
  };
}
