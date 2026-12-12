import { buildSystemPrompt, formatVietnamTime, vietnamDay } from './system-prompt';

describe('Vietnam time', () => {
  it('formats the wall clock of UTC+7', () => {
    expect(formatVietnamTime(new Date('2026-12-11T01:05:00Z'))).toBe('11/12/2026 08:05');
  });

  it('moves to the next calendar day at 17:00 UTC, which is midnight in Vietnam', () => {
    expect(vietnamDay(new Date('2026-12-11T16:59:59Z'))).toBe('2026-12-11');
    expect(vietnamDay(new Date('2026-12-11T17:00:00Z'))).toBe('2026-12-12');
    expect(formatVietnamTime(new Date('2026-12-11T17:30:00Z'))).toBe('12/12/2026 00:30');
  });
});

describe('buildSystemPrompt', () => {
  it('tells the model the current Vietnam time and that tools are the only source of prices', () => {
    const prompt = buildSystemPrompt(new Date('2026-12-11T01:05:00Z'));
    expect(prompt).toContain('11/12/2026 08:05');
    expect(prompt).toContain('công cụ');
  });
});
