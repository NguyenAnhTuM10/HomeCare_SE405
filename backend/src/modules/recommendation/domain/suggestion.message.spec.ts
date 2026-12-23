import type { RecommendationItem } from '@homecare/shared';
import {
  buildSuggestionMessage,
  hasMeaningfulTrigger,
  isSuggestionHour,
  vietnamDay,
} from './suggestion.message';

const service: RecommendationItem['service'] = {
  id: 's1',
  code: 'cleaning-aircon',
  title: 'Vệ sinh máy lạnh',
  subtitle: 'Dàn lạnh',
  domain: 'CLEANING',
  basePrice: 180_000,
  durationMin: 60,
  responseLabel: null,
  demandLabel: null,
};

describe('proactive suggestion message (HC-48)', () => {
  it('uses only real trigger reasons, not the POPULAR fallback', () => {
    const popularOnly: RecommendationItem = {
      service,
      score: 10,
      reasons: [{ code: 'POPULAR', text: 'Dịch vụ phổ biến được nhiều khách HomeCare lựa chọn.' }],
      deviceId: null,
      deviceName: null,
      reminderId: null,
      dueDate: null,
    };
    expect(hasMeaningfulTrigger(popularOnly)).toBe(false);

    const weather: RecommendationItem = {
      ...popularOnly,
      score: 60,
      reasons: [
        {
          code: 'WEATHER_HOT',
          text: 'Trời nóng 37°C — nên vệ sinh máy lạnh để máy chạy hiệu quả.',
        },
        {
          code: 'NEARBY_TECHNICIANS',
          text: 'Có 2 kỹ thuật viên phục vụ Quận 7, có thể đến sớm.',
        },
        { code: 'POPULAR', text: 'Dịch vụ phổ biến được nhiều khách HomeCare lựa chọn.' },
      ],
    };
    expect(hasMeaningfulTrigger(weather)).toBe(true);
    const message = buildSuggestionMessage(weather);
    expect(message).toContain('37°C');
    expect(message).toContain('Có 2 kỹ thuật viên phục vụ Quận 7');
    expect(message).toContain('Vệ sinh máy lạnh');
  });

  it('does not invent a number when there is no trigger', () => {
    const message = buildSuggestionMessage({
      service,
      score: 10,
      reasons: [{ code: 'POPULAR', text: 'Dịch vụ phổ biến.' }],
      deviceId: null,
      deviceName: null,
      reminderId: null,
      dueDate: null,
    });
    expect(message).toBe('Dịch vụ "Vệ sinh máy lạnh" được nhiều khách HomeCare lựa chọn.');
  });

  it('groups rate-limit keys by the Vietnam day (UTC+7)', () => {
    expect(vietnamDay(new Date('2026-12-22T16:59:59Z'))).toBe('2026-12-22');
    expect(vietnamDay(new Date('2026-12-22T17:00:00Z'))).toBe('2026-12-23');
  });

  it.each([
    ['07:59', '2026-12-23T00:59:00Z', false],
    ['08:00', '2026-12-23T01:00:00Z', true],
    ['19:59', '2026-12-23T12:59:00Z', true],
    ['20:00', '2026-12-23T13:00:00Z', false],
    ['00:30', '2026-12-22T17:30:00Z', false],
  ])('checks the suggestion window at %s Vietnam time (%s)', (_localTime, utcTime, expected) => {
    expect(isSuggestionHour(new Date(utcTime))).toBe(expected);
  });
});
