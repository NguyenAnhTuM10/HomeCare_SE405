import { addWatched, isDoubleTap, shouldMountPlayer, videoProblem } from './video-logic';

describe('luật video', () => {
  it('giữ tối đa 3 trình phát quanh video đang xem', () => {
    const mounted = [0, 1, 2, 3, 4, 5].filter((i) => shouldMountPlayer(i, 3));
    expect(mounted).toEqual([2, 3, 4]);
  });
  it('chặn video quá 60 giây hoặc quá 30 MB, nhận video đúng giới hạn', () => {
    expect(videoProblem(60, 30 * 1024 * 1024)).toBeNull();
    expect(videoProblem(61, 1)).toMatch('60 giây');
    expect(videoProblem(10, 30 * 1024 * 1024 + 1)).toMatch('30 MB');
    expect(videoProblem(null, null)).toBeNull();
  });
  it('nhận chạm đúp dưới 300ms', () => {
    expect(isDoubleTap(1000, 1200)).toBe(true);
    expect(isDoubleTap(1000, 1400)).toBe(false);
  });
});

it('adds up watched seconds across loops and ignores jumps', () => {
  let watched = addWatched({ total: 0, at: null }, 8, 9);
  expect(watched.total).toBe(0);
  watched = addWatched(watched, 8.5, 9);
  watched = addWatched(watched, 0.25, 9);
  expect(watched.total).toBeCloseTo(1.25);
  expect(addWatched(watched, 6, 9).total).toBeCloseTo(1.25);
});
