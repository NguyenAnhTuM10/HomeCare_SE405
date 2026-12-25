import type { RecommendationItem } from '@homecare/shared';
import { ProactiveSuggestionService } from './proactive-suggestion.service';

const item: RecommendationItem = {
  service: {
    id: 's1',
    code: 'cleaning-aircon',
    title: 'Vệ sinh máy lạnh',
    subtitle: 'Dàn lạnh',
    domain: 'CLEANING',
    basePrice: 180_000,
    durationMin: 60,
    responseLabel: null,
    demandLabel: null,
  },
  score: 60,
  reasons: [
    {
      code: 'WEATHER_HOT',
      text: 'Trời nóng 35°C — nên vệ sinh máy lạnh để máy chạy hiệu quả.',
    },
  ],
  deviceId: 'd1',
  deviceName: 'Máy lạnh phòng ngủ',
  reminderId: null,
  dueDate: null,
};

describe('ProactiveSuggestionService (HC-48)', () => {
  const recommendations = { getRecommendations: jest.fn() };
  const profile = {
    getSuggestionLocation: jest.fn(),
    listSuggestionCandidateUserIds: jest.fn(),
  };
  const notifications = { send: jest.fn() };
  const redis = { set: jest.fn() };
  const config = { get: jest.fn().mockReturnValue('homecare') };
  const service = new ProactiveSuggestionService(
    recommendations as never,
    profile as never,
    notifications as never,
    config as never,
    redis as never,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    config.get.mockReturnValue('homecare');
    redis.set.mockResolvedValue('OK');
    profile.listSuggestionCandidateUserIds.mockResolvedValue(['u1']);
    profile.getSuggestionLocation.mockResolvedValue({ lat: 10.734, lng: 106.721 });
    recommendations.getRecommendations.mockResolvedValue({ items: [item] });
  });

  it('skips the day lock and candidate scan at 00:30 Vietnam time', async () => {
    await expect(service.tick(new Date('2026-12-22T17:30:00Z'))).resolves.toBe(0);
    expect(redis.set).not.toHaveBeenCalled();
    expect(profile.listSuggestionCandidateUserIds).not.toHaveBeenCalled();
    expect(notifications.send).not.toHaveBeenCalled();
  });

  it('does nothing when another replica already holds the day lock', async () => {
    redis.set.mockResolvedValue(null);
    await expect(service.tick(new Date('2026-12-22T03:00:00Z'))).resolves.toBe(0);
    expect(profile.listSuggestionCandidateUserIds).not.toHaveBeenCalled();
  });

  it('sends one notification per user per day with the real reason text', async () => {
    await expect(service.suggestForUser('u1', '2026-12-22')).resolves.toBe(true);
    expect(notifications.send).toHaveBeenCalledWith(
      'u1',
      'recommendation.suggested',
      expect.objectContaining({
        serviceId: 's1',
        deviceId: 'd1',
        message: expect.stringContaining('35°C'),
      }),
      { dedupeKey: 'recommendation:u1:2026-12-22' },
    );
  });

  it('uses the default address as location and the same day key when ticking', async () => {
    await service.tick(new Date('2026-12-22T03:00:00Z'));
    expect(redis.set).toHaveBeenCalledWith(
      'homecare:recommendation:push:day:2026-12-22',
      '1',
      'EX',
      23 * 60 * 60,
      'NX',
    );
    expect(recommendations.getRecommendations).toHaveBeenCalledWith('u1', {
      lat: 10.734,
      lng: 106.721,
      limit: 1,
    });
  });

  it('skips a customer without a real trigger (POPULAR fallback only)', async () => {
    recommendations.getRecommendations.mockResolvedValue({
      items: [
        {
          ...item,
          reasons: [
            { code: 'POPULAR', text: 'Dịch vụ phổ biến được nhiều khách HomeCare lựa chọn.' },
          ],
        },
      ],
    });
    await expect(service.suggestForUser('u1', '2026-12-22')).resolves.toBe(false);
    expect(notifications.send).not.toHaveBeenCalled();
  });

  it('sends no location when the customer has no default address', async () => {
    profile.getSuggestionLocation.mockResolvedValue(null);
    await service.suggestForUser('u1', '2026-12-22');
    expect(recommendations.getRecommendations).toHaveBeenCalledWith('u1', { limit: 1 });
  });

  it('reaches customers beyond the first batch', async () => {
    const firstBatch = Array.from({ length: 500 }, (_, i) => `u${i}`);
    profile.listSuggestionCandidateUserIds
      .mockResolvedValueOnce(firstBatch)
      .mockResolvedValueOnce(['u500']);
    await expect(service.tick(new Date('2026-12-22T03:00:00Z'))).resolves.toBe(501);
    expect(profile.listSuggestionCandidateUserIds.mock.calls).toEqual([
      [undefined, 500],
      ['u499', 500],
    ]);
    expect(notifications.send).toHaveBeenLastCalledWith(
      'u500',
      'recommendation.suggested',
      expect.anything(),
      { dedupeKey: 'recommendation:u500:2026-12-22' },
    );
  });

  it('continues with other users when one fails', async () => {
    profile.listSuggestionCandidateUserIds.mockResolvedValue(['u1', 'u2']);
    recommendations.getRecommendations
      .mockRejectedValueOnce(new Error('db blip'))
      .mockResolvedValueOnce({ items: [item] });
    await expect(service.tick(new Date('2026-12-22T03:00:00Z'))).resolves.toBe(1);
  });
});
