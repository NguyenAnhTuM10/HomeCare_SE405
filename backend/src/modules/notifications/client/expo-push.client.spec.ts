import { ConfigService } from '@nestjs/config';
import { AppConfig } from '../../../common/config/app-config';
import { ExpoPushClient } from './expo-push.client';

describe('ExpoPushClient', () => {
  afterEach(() => jest.restoreAllMocks());

  it.each([undefined, 'test-token'])('sends the configured authorization header', async (token) => {
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json({ data: [] }));
    const config = new AppConfig(new ConfigService({ EXPO_ACCESS_TOKEN: token }));
    await new ExpoPushClient(config).send([]);
    const headers = new Headers(fetchMock.mock.calls[0][1]?.headers);
    expect(headers.get('Authorization')).toBe(token ? `Bearer ${token}` : null);
  });

  it('passes the category, channel and expiration of a message to Expo only when set', async () => {
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json({ data: [] }));
    const config = new AppConfig(new ConfigService({}));
    const plain = { to: 'ExponentPushToken[a]', title: 't', body: 'b', data: {} };
    const offer = {
      ...plain,
      to: 'ExponentPushToken[b]',
      categoryId: 'job_offer',
      channelId: 'job-offers',
      expiration: 1_765_333_800,
    };
    await new ExpoPushClient(config).send([offer, plain]);
    const [sentOffer, sentPlain] = JSON.parse(fetchMock.mock.calls[0][1]?.body as string);
    expect(sentOffer).toEqual({ ...offer, sound: 'default', priority: 'high' });
    // No category, channel or expiration keys on an ordinary push
    expect(sentPlain).toEqual({ ...plain, sound: 'default', priority: 'high' });
  });
});
