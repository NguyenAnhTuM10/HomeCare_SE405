import { api } from '@/lib/api-client';
import { getCommunityVideo } from './community-api';

jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));
jest.mock('@/lib/api-client', () => ({ api: jest.fn() }), { virtual: true });
jest.mock('@/features/technician/reports/report', () => ({}), { virtual: true });

const videoId = '0196cc21-79e3-7123-8123-000000000001';

// App từng đọc câu trả lời này bằng dạng video trong bài viết nên luôn lỗi ngầm và không biết video đã xong.
it.each([
  { videoId, status: 'READY' },
  { videoId, status: 'FAILED', failReason: 'INVALID' },
])('reads the processing state the server really sends: $status', async (answer) => {
  jest.mocked(api).mockResolvedValueOnce(answer);
  await expect(getCommunityVideo(videoId)).resolves.toEqual(answer);
});
