/** Đường dẫn video phải giữ nguyên trong một giờ để máy người xem nhớ được, và không sống quá hai giờ. */
import { CommunityVideoService } from './community-video.service';

const row = {
  id: 'video',
  status: 'READY',
  durationSeconds: 10,
  width: 720,
  height: 1280,
} as never;

describe('đường dẫn video đã ký', () => {
  const config = { get: () => 'khóa-ký-dùng-cho-test-đủ-dài-32-ký-tự' };
  const videos = new CommunityVideoService(
    {} as never,
    {} as never,
    {} as never,
    config as never,
    {} as never,
  );
  const pathAt = (iso: string) => {
    jest.useFakeTimers().setSystemTime(new Date(iso));
    return videos.present(row, 'post').path!;
  };
  afterEach(() => jest.useRealTimers());

  it('không đổi trong cùng một giờ, đổi khi sang giờ sau', () => {
    const first = pathAt('2026-12-24T10:00:01Z');
    expect(pathAt('2026-12-24T10:59:59Z')).toBe(first);
    expect(pathAt('2026-12-24T11:00:01Z')).not.toBe(first);
  });

  it.each(['2026-12-24T10:00:01Z', '2026-12-24T10:59:59Z'])(
    'lúc %s sống từ một tới hai giờ',
    (iso) => {
      const expires = Number(new URLSearchParams(pathAt(iso).split('?')[1]).get('expires'));
      const hours = (expires - Date.parse(iso)) / 3_600_000;
      expect(hours).toBeGreaterThanOrEqual(1);
      expect(hours).toBeLessThanOrEqual(2);
    },
  );
});
