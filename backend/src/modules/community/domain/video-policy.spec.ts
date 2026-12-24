/** Mốc ngày địa phương và biên HTTP Range. */
import { byteRange, vietnamDay } from './video-policy';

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
