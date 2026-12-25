import type { Redis } from 'ioredis';
import { ReverseAddressService } from './reverse-address.service';

const empty = { line1: null, ward: null, district: null, city: null };
const reply = (address: Record<string, string>) =>
  ({ ok: true, json: () => Promise.resolve({ address }) }) as unknown as Response;

describe('ReverseAddressService (đợt 1, B1/B2)', () => {
  const store = new Map<string, string>();
  const redis = {
    get: jest.fn((key: string) => Promise.resolve(store.get(key) ?? null)),
    set: jest.fn((key: string, value: string, ...args: unknown[]) => {
      if (args.includes('NX') && store.has(key)) return Promise.resolve(null);
      store.set(key, value);
      return Promise.resolve('OK');
    }),
  };
  const service = new ReverseAddressService(redis as unknown as Redis);
  const fetchMock = jest.spyOn(global, 'fetch');

  beforeEach(() => {
    store.clear();
    fetchMock.mockReset();
  });
  afterAll(() => fetchMock.mockRestore());

  it('ghép số nhà + đường, đổi tên thành phố, gợi ý quận và nhớ đệm', async () => {
    fetchMock.mockResolvedValue(
      reply({
        house_number: '3',
        road: 'Nguyễn Lương Bằng',
        suburb: 'Phường Tân Mỹ',
        town: 'Nhà Bè',
        city: 'Thành phố Hồ Chí Minh',
        country_code: 'vn',
      }),
    );
    const query = { lat: 10.72961234, lng: 106.72149876 };
    const expected = {
      line1: '3 Nguyễn Lương Bằng',
      ward: 'Phường Tân Mỹ',
      district: 'Quận 7',
      city: 'TP.HCM',
    };

    await expect(service.lookup(query)).resolves.toEqual(expected);
    await expect(service.lookup(query)).resolves.toEqual(expected);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toContain('lat=10.7296&lon=106.7215');
  });

  it('không có đường thì line1 null; tỉnh khác giữ tên và không gợi ý quận', async () => {
    fetchMock.mockResolvedValue(
      reply({ house_number: '3', city: 'Thành phố Đà Nẵng', country_code: 'vn' }),
    );
    await expect(service.lookup({ lat: 16.05, lng: 108.2 })).resolves.toEqual({
      ...empty,
      city: 'Thành phố Đà Nẵng',
    });
  });

  it('ngoài Việt Nam trả hết null', async () => {
    fetchMock.mockResolvedValue(reply({ road: 'Main', country_code: 'kh' }));
    await expect(service.lookup({ lat: 11.5, lng: 104.9 })).resolves.toEqual(empty);
  });

  it.each([
    ['mạng lỗi', () => fetchMock.mockRejectedValue(new Error('timeout'))],
    ['HTTP 503', () => fetchMock.mockResolvedValue({ ok: false } as Response)],
    [
      'dữ liệu lạ',
      () =>
        fetchMock.mockResolvedValue({
          ok: true,
          json: () => Promise.resolve({ error: 'x' }),
        } as Response),
    ],
  ])('%s thì trả null và không nhớ đệm', async (_name, arrange) => {
    arrange();
    await expect(service.lookup({ lat: 10.77, lng: 106.7 })).resolves.toEqual(empty);
    expect([...store.keys()].filter((key) => key !== 'geo:reverse:slot')).toEqual([]);
  });

  it('đang bị giới hạn 1 lượt/giây thì chờ tối đa 2 giây rồi trả null, không gọi mạng', async () => {
    jest.useFakeTimers();
    store.set('geo:reverse:slot', '1');
    const result = service.lookup({ lat: 10.77, lng: 106.7 });
    await jest.advanceTimersByTimeAsync(2500);
    await expect(result).resolves.toEqual(empty);
    expect(fetchMock).not.toHaveBeenCalled();
    jest.useRealTimers();
  });
});
