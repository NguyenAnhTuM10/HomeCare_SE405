// Test đồng hồ duyệt báo giá theo spec resale §6.2.
// Hai màn khách và KTV dùng chung cách tính theo thời gian đã trôi.
import { clockLabel, secondsLeft } from './quote-countdown';

it.each([
  [0, '0:00'],
  [59, '0:59'],
  [60, '1:00'],
  [900, '15:00'],
] as const)('còn %i giây lúc nhận và hiển thị %s', (seconds, label) => {
  expect(secondsLeft(seconds, 0)).toBe(seconds);
  expect(clockLabel(seconds)).toBe(label);
});

it.each([
  [999, 60],
  [1000, 59],
  [1001, 59],
  [59_999, 1],
  [60_000, 0],
  [61_001, 0],
])('từ 60 giây, sau %i ms còn %i giây', (elapsedMs, expected) => {
  expect(secondsLeft(60, elapsedMs)).toBe(expected);
});
