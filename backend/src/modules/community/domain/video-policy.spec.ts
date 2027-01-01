/** Mốc ngày địa phương và biên HTTP Range. */
import { byteRange, vietnamDay, watchedPercent, watchSignals } from './video-policy';

describe('video policy', () => {
  it('changes day at midnight in Vietnam', () => {
    expect(vietnamDay(new Date('2026-12-24T16:59:59.999Z')).toISOString()).toBe(
      '2026-12-24T00:00:00.000Z',
    );
    expect(vietnamDay(new Date('2026-12-24T17:00:00.000Z')).toISOString()).toBe(
      '2026-12-25T00:00:00.000Z',
    );
  });

  it.each([
    ['bytes=0-0', { start: 0, end: 0 }],
    ['bytes=4-', { start: 4, end: 9 }],
    ['bytes=-3', { start: 7, end: 9 }],
    ['bytes=9-20', { start: 9, end: 9 }],
    ['bytes=10-', null],
    ['bytes=-0', null],
    ['bytes=3-2', null],
    ['bytes=0-1,4-9', null],
  ])('parses %s', (header, expected) => {
    expect(byteRange(header, 10)).toEqual(expected);
  });
});

describe('độ xem hết video', () => {
  it('phần trăm do server tính, chặn 0 tới 100, không biết độ dài thì bỏ', () => {
    expect(watchedPercent(4.5, 9)).toBe(50);
    expect(watchedPercent(600, 9)).toBe(100);
    expect(watchedPercent(0, 9)).toBe(0);
    expect(watchedPercent(5, null)).toBeNull();
    expect(watchedPercent(undefined, 9)).toBeNull();
  });

  it('mỗi mốc chỉ ghi một lần; lướt qua video dài thì không tính là quan tâm', () => {
    expect(watchSignals(null, 10, 30)).toEqual([]);
    expect(watchSignals(10, 20, 30)).toEqual(['VIEW']);
    expect(watchSignals(20, 90, 30)).toEqual(['FINISH']);
    expect(watchSignals(null, 100, 30)).toEqual(['VIEW', 'FINISH']);
    expect(watchSignals(90, 100, 30)).toEqual([]);
    expect(watchSignals(null, 10, 4)).toEqual(['VIEW']);
  });
});
