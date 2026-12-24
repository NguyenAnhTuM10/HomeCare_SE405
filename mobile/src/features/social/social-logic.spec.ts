import { commissionAmount, compactCount, keptRateLine, relationLabel } from './social-logic';
import { joinMediaUrl } from '../../lib/media-url';
import { directTimeline, mergeDirect } from './direct-chat-state';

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
      'Shop đã giảm hoa hồng còn 2% từ 10/12. Nội dung bạn đăng trước đó vẫn hưởng 15% tới 9/1.',
    );
    expect(line(0)).toContain('tắt hoa hồng');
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
  });
});
