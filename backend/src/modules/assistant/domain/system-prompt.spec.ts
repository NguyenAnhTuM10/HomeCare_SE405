import { buildSystemPrompt, formatVietnamTime, vietnamDay, vietnamWeekday } from './system-prompt';

describe('Vietnam time', () => {
  it('formats the wall clock of UTC+7', () => {
    expect(formatVietnamTime(new Date('2026-12-11T01:05:00Z'))).toBe('11/12/2026 08:05');
  });

  it('moves to the next calendar day at 17:00 UTC, which is midnight in Vietnam', () => {
    expect(vietnamDay(new Date('2026-12-11T16:59:59Z'))).toBe('2026-12-11');
    expect(vietnamDay(new Date('2026-12-11T17:00:00Z'))).toBe('2026-12-12');
    expect(formatVietnamTime(new Date('2026-12-11T17:30:00Z'))).toBe('12/12/2026 00:30');
    expect(vietnamWeekday(new Date('2026-12-11T16:59:59Z'))).toBe('Thứ Sáu');
    expect(vietnamWeekday(new Date('2026-12-11T17:00:00Z'))).toBe('Thứ Bảy');
  });
});

describe('buildSystemPrompt', () => {
  it('tells the model the current Vietnam day and time, so "thứ 7" resolves to a date', () => {
    expect(buildSystemPrompt(new Date('2026-12-11T01:05:00Z'))).toContain(
      'Bây giờ là Thứ Sáu, 11/12/2026 08:05',
    );
  });

  it('says that only the customer pressing the button on the draft card books', () => {
    const prompt = buildSystemPrompt(new Date('2026-12-11T01:05:00Z'));
    expect(prompt).toContain('create_booking_draft');
    expect(prompt).toContain('bấm nút Xác nhận trên thẻ');
    expect(prompt).toContain('+07:00');
  });

  it('knows the marketplace exists and sends detailed questions to support chat', () => {
    const prompt = buildSystemPrompt(new Date('2026-12-11T01:05:00Z'));
    expect(prompt).toContain('Chợ mua bán đồ gia dụng mới và đồ cũ');
    expect(prompt).toContain('Chat hỗ trợ trong tab Tài khoản');
  });
});
