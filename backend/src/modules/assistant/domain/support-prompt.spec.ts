import { buildSupportSystemPrompt } from './support-prompt';

describe('buildSupportSystemPrompt', () => {
  const now = new Date('2026-12-18T04:00:00Z');

  it('gives the Vietnam time and whether the ticket is about a booking', () => {
    expect(buildSupportSystemPrompt(now, { bookingId: null })).toContain(
      'Bây giờ là Thứ Sáu, 18/12/2026 11:00',
    );
    expect(buildSupportSystemPrompt(now, { bookingId: 'b-1' })).toContain('lịch hẹn có id b-1');
  });

  it('forbids answering policy questions and lists every handoff reason', () => {
    const prompt = buildSupportSystemPrompt(now, { bookingId: null });
    expect(prompt).toContain('Không tự trả lời về chính sách hủy lịch');
    for (const reason of ['MONEY', 'SAFETY', 'CUSTOMER_REQUEST', 'BOT_UNRESOLVED']) {
      expect(prompt).toContain(`reason ${reason}`);
    }
  });
});
