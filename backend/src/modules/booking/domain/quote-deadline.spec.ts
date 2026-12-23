/** Hạn 15 phút của báo giá trong lượt kiểm định (spec resale §6.2). */
import { isQuoteExpired, quoteSecondsLeft } from './quote-deadline';

const created = new Date('2026-12-23T08:00:00.000Z');
const after = (ms: number) => new Date(created.getTime() + ms);

it.each([
  [0, 900, false],
  [60_000, 840, false],
  [899_999, 1, false],
  [900_000, 0, true],
  [3_600_000, 0, true],
])('sau %i ms còn %i giây', (ms, left, expired) => {
  expect(quoteSecondsLeft(created, after(ms))).toBe(left);
  expect(isQuoteExpired(created, after(ms))).toBe(expired);
});
