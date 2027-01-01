import {
  commissionAmount,
  compactCount,
  keptRateLine,
  relationLabel,
  salesLine,
  walletHead,
} from './social-logic';
import { joinMediaUrl } from '../../lib/media-url';
import { directTimeline, mergeDirect, splitInbox, totalUnread } from './direct-chat-state';
import type { DirectThread } from '@homecare/shared';

const id = '01900000-0000-7000-8000-000000000001';

describe('hoa hồng', () => {
  it('đồ mới theo tỷ lệ shop, đồ cũ 1%, làm tròn xuống', () => {
    expect(
      commissionAmount({ ref: { kind: 'PRODUCT', id }, price: 2_490_000, commissionPercent: 8 }),
    ).toBe(199_200);
    expect(
      commissionAmount({ ref: { kind: 'LISTING', id }, price: 3_500_050, commissionPercent: 0 }),
    ).toBe(35_000);
    expect(
      commissionAmount({ ref: { kind: 'PRODUCT', id }, price: 100_000, commissionPercent: 0 }),
    ).toBeNull();
  });
});

describe('mức hoa hồng cũ', () => {
  const kept = {
    percent: 15,
    cutAt: '2026-12-10T05:00:00.000Z',
    until: '2027-01-09T05:00:00.000Z',
  };
  const line = (commissionPercent: number) =>
    keptRateLine({ item: { commissionPercent }, kept } as Parameters<typeof keptRateLine>[0]);

  it('nói mức mới, mức còn hưởng và ngày hết', () => {
    expect(line(2)).toBe(
      'Nội dung bạn đăng trước 10/12 vẫn hưởng 15% tới 9/1, dù shop nay trả 2%.',
    );
    expect(line(0)).toContain('dù shop đã tắt hoa hồng');
  });
});

describe('ví của người bán', () => {
  it('số dư âm hiện thành khoản nợ có giải thích, không mang dấu trừ', () => {
    expect(walletHead(-100_000)).toMatchObject({ amount: 100_000, label: 'Bạn đang nợ HomeCare' });
    expect(walletHead(-100_000).hint).toContain('phí giao hàng hai chiều');
    expect(walletHead(0)).toEqual({ amount: 0, label: 'Số dư rút được', hint: null });
  });

  it('trang Bán hàng nói rõ còn nợ hay chỉ tiền bán âm', () => {
    const line = (available: number, sales: number) =>
      salesLine({ available, sales: { available: sales, pending: 970_000 } });
    expect(line(-100_000, -100_000)).toBe('Đang nợ 100.000đ phí trả hàng · Đang giữ 970.000đ');
    expect(line(514_000, -100_000)).toBe(
      'Tiền bán âm 100.000đ vì phí trả hàng, chưa đăng thêm món được · Đang giữ 970.000đ',
    );
    expect(line(870_000, 870_000)).toBe('Đã về 870.000đ · Đang giữ 970.000đ');
  });
});

describe('hiển thị', () => {
  it('nhãn quan hệ và số gọn', () => {
    expect(relationLabel('FRIENDS')).toBe('Bạn bè');
    expect(relationLabel('FOLLOWS_ME')).toBe('Theo dõi lại');
    expect(compactCount(999)).toBe('999');
    expect(compactCount(1250)).toBe('1,2N');
  });
  it('ghép địa chỉ media có hoặc không có /api/v1', () => {
    const base = 'http://10.0.0.2:4000/api/v1';
    expect(joinMediaUrl(base, '/api/v1/social/media/a/avatar')).toBe(
      'http://10.0.0.2:4000/api/v1/social/media/a/avatar',
    );
    expect(joinMediaUrl(base, '/community/media/a/b')).toBe(base + '/community/media/a/b');
  });
});

describe('chat bạn bè', () => {
  it('bỏ tin chờ khi bản thật đã về và không nhân đôi tin', () => {
    const message = {
      id,
      threadId: id,
      clientMessageId: id,
      isMine: true,
      body: 'Chào',
      cipher: null,
      item: null,
      post: null,
      readAt: null,
      createdAt: '2026-12-24T00:00:00.000Z',
    };
    const merged = mergeDirect([message], [message]);
    expect(merged).toHaveLength(1);
    const pending = [
      {
        clientMessageId: id,
        body: 'Chào',
        createdAt: message.createdAt,
        state: 'sending' as const,
      },
    ];
    expect(directTimeline(merged, pending).map((item) => item.kind)).toEqual(['message']);
    // Dòng báo đổi mã nằm giữa tin mới (đứng trước trong danh sách đảo) và tin cũ.
    const later = {
      ...message,
      id: 'b',
      clientMessageId: 'b',
      createdAt: '2026-12-26T00:00:00.000Z',
    };
    const kinds = (changedAt: string) =>
      directTimeline([later, message], [], changedAt).map((item) => item.kind);
    expect(kinds('2026-12-25T00:00:00.000Z')).toEqual(['message', 'keyChanged', 'message']);
    expect(kinds('2026-12-01T00:00:00.000Z')).toEqual(['message', 'message', 'keyChanged']);
  });
});

describe('hộp thư', () => {
  const thread = (status: DirectThread['status'], unread: number, shop = false) =>
    ({ status, unread, shop: shop ? { id } : null }) as DirectThread;

  it('tách lời mời nhận được khỏi cuộc thường và gian hàng, số chưa đọc tính cả lời mời', () => {
    const all = [
      thread('REQUEST_RECEIVED', 2),
      thread('OPEN', 1),
      thread('REQUEST_SENT', 0),
      thread('READ_ONLY', 0),
      thread('OPEN', 4, true),
    ];
    const { requests, chats, shops } = splitInbox(all);
    expect(requests.map((t: DirectThread) => t.status)).toEqual(['REQUEST_RECEIVED']);
    expect(chats.map((t: DirectThread) => t.status)).toEqual(['OPEN', 'REQUEST_SENT', 'READ_ONLY']);
    expect(shops).toHaveLength(1);
    expect(totalUnread([...requests, ...chats])).toBe(3);
  });
});
