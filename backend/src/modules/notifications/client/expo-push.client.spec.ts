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
});
