import { buildSupportSystemPrompt } from './support-prompt';

describe('buildSupportSystemPrompt', () => {
  const now = new Date('2026-12-18T04:00:00Z');

  it('gives the Vietnam time and whether the ticket is about a booking', () => {
    expect(buildSupportSystemPrompt(now, { bookingId: null })).toContain(
      'Bây giờ là Thứ Sáu, 18/12/2026 11:00',
    );
    expect(buildSupportSystemPrompt(now, { bookingId: 'b-1' })).toContain('lịch hẹn có id b-1');
  });

  // Bot từng trả lời "HomeCare không có mua bán đồ cũ" vì lời dặn viết từ trước khi có Chợ.
  it('knows the marketplace exists and looks it up before saying a feature is missing', () => {
    const prompt = buildSupportSystemPrompt(now, { bookingId: null });
    for (const topic of ['Chợ', 'đồ cũ', 'trả giá', 'kiểm định', 'Cộng đồng', 'Ví']) {
      expect(prompt).toContain(topic);
    }
    expect(prompt).toContain('Chưa tra thì không được nói app không có một tính năng');
  });

  it('answers policy questions only from search_policies with the source, and lists every handoff reason', () => {
    const prompt = buildSupportSystemPrompt(now, { bookingId: null });
    expect(prompt).toContain('gọi search_policies trước');
    expect(prompt).toContain('"Nguồn: "');
    expect(prompt).toContain('khách hỏi về hoàn tiền');
    for (const reason of ['MONEY', 'SAFETY', 'CUSTOMER_REQUEST', 'BOT_UNRESOLVED']) {
      expect(prompt).toContain(`reason ${reason}`);
    }
  });
});
