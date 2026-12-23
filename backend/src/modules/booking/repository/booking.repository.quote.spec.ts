// Kiểm thử BookingRepository cho HC-101 và báo giá kiểm định (§6.2, §6.5).
// Tách client mặc định khỏi tx để phát hiện truy vấn chạy ngoài giao dịch.
import type { DbClient } from '../../../common/prisma/prisma.service';
import { BookingRepository } from './booking.repository';

function setup() {
  const bookingReview = { findUnique: jest.fn(), create: jest.fn(), aggregate: jest.fn() };
  const repairQuote = {
    findFirst: jest.fn(),
    findMany: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  };
  const booking = { update: jest.fn() };
  const tx = { bookingReview, repairQuote, booking } as unknown as DbClient;
  const repo = new BookingRepository({} as never);
  return { repo, tx, bookingReview, repairQuote, booking };
}

describe('BookingRepository – đánh giá và báo giá', () => {
  it.each([true, false])(
    'tra đánh giá theo khóa duy nhất bookingId, tồn tại = %s',
    async (exists) => {
      const { repo, tx, bookingReview } = setup();
      bookingReview.findUnique.mockResolvedValue(exists ? { bookingId: 'b' } : null);
      await expect(repo.hasReview('b', tx)).resolves.toBe(exists);
      expect(bookingReview.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { bookingId: 'b' } }),
      );
    },
  );

  it('ghi đủ dữ liệu đánh giá do service truyền', async () => {
    const { repo, tx, bookingReview } = setup();
    const data = { bookingId: 'b', technicianId: 't', stars: 4, comment: null };
    await repo.createReview(data, tx);
    expect(bookingReview.create).toHaveBeenCalledWith(expect.objectContaining({ data }));
  });

  it.each([4.25, null])('chỉ lấy điểm của đúng KTV, giữ nguyên %s', async (stars) => {
    const { repo, tx, bookingReview } = setup();
    bookingReview.aggregate.mockResolvedValue({ _avg: { stars } });
    await expect(repo.averageTechnicianStars('t', tx)).resolves.toBe(stars);
    expect(bookingReview.aggregate).toHaveBeenCalledWith({
      where: { technicianId: 't' },
      _avg: { stars: true },
    });
  });

  it('lọc chủ lịch ngay trong truy vấn ảnh để không lộ ảnh qua mã báo giá', async () => {
    const { repo, tx, repairQuote } = setup();
    repairQuote.findFirst.mockResolvedValue({ photos: ['photo'] });
    await repo.findOwnedQuotePhotos('b', 'q', 'customer', tx);
    expect(repairQuote.findFirst).toHaveBeenCalledWith({
      where: { id: 'q', bookingId: 'b', booking: { customerId: 'customer' } },
      select: { photos: true },
    });
  });

  it('xếp mới nhất trước, phân định bằng id khi trùng giờ và bỏ decidedAt', async () => {
    const { repo, tx, repairQuote } = setup();
    repairQuote.findMany.mockResolvedValue([]);
    await repo.listQuotes('b', tx);
    expect(repairQuote.findMany).toHaveBeenCalledWith({
      where: { bookingId: 'b' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      omit: { decidedAt: true },
    });
  });

  it('giữ giá và giờ tạo do service chốt', async () => {
    const { repo, tx, repairQuote } = setup();
    const data = {
      bookingId: 'b',
      lines: [{ code: 'washer.drain-pump', price: 300_000, title: 'Bơm xả' }],
      note: 'Hỏng',
      photos: ['photo'],
      amount: 300_000,
      total: 465_000,
      createdAt: new Date('2026-12-24T08:00:00Z'),
    };
    repairQuote.create.mockResolvedValue({ ...data, id: 'q', approved: null });
    await repo.createQuote(data, tx);
    expect(repairQuote.create).toHaveBeenCalledWith(expect.objectContaining({ data }));
  });

  it.each([true, false])('ghi đúng thời điểm quyết định khi approved = %s', async (approved) => {
    const { repo, tx, repairQuote } = setup();
    const decidedAt = new Date('2026-12-24T08:14:00Z');
    await repo.setQuoteDecision('q', approved, decidedAt, tx);
    expect(repairQuote.update).toHaveBeenCalledWith({
      where: { id: 'q' },
      data: { approved, decidedAt },
    });
  });

  it('chỉ tăng phiên bản khi chưa duyệt', async () => {
    const { repo, tx, booking } = setup();
    await repo.updateBookingForQuote('b', null, tx);
    expect(booking.update).toHaveBeenCalledWith({
      where: { id: 'b' },
      data: { version: { increment: 1 } },
    });
  });

  it('khi duyệt tăng phiên bản, cộng subtotal và chốt total đã trừ giảm giá', async () => {
    const { repo, tx, booking } = setup();
    await repo.updateBookingForQuote('b', { amount: 300_000, total: 440_000 }, tx);
    expect(booking.update).toHaveBeenCalledWith({
      where: { id: 'b' },
      data: {
        version: { increment: 1 },
        subtotal: { increment: 300_000 },
        total: 440_000,
      },
    });
  });
});
