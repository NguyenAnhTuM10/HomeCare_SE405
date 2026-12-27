// Kiểm ba điều dễ sai: chỉ tải một lần, không nhớ ảnh "bị chặn" của OSM, không nhận ô ngoài bản đồ.
import type Redis from 'ioredis';
import { MapTileService, MAX_TILE_BYTES, TILES_PER_WEEK } from './map-tile.service';

const png = Buffer.from('anh-ban-do');
const reply = (headers: Record<string, string> = {}, status = 200) =>
  new Response(png, { status, headers: { 'content-type': 'image/png', ...headers } });

function setup(alreadyStored = 0) {
  const store = new Map<string, Buffer>();
  let count = alreadyStored;
  const redis = {
    getBuffer: jest.fn((key: string) => Promise.resolve(store.get(key) ?? null)),
    incr: jest.fn(() => Promise.resolve(++count)),
    expire: jest.fn(() => Promise.resolve(1)),
    set: jest.fn((key: string, value: Buffer) => Promise.resolve(store.set(key, value) && 'OK')),
  };
  return { service: new MapTileService(redis as unknown as Redis), redis };
}

describe('MapTileService', () => {
  const fetchMock = jest.spyOn(globalThis, 'fetch');
  beforeEach(() => fetchMock.mockReset());
  afterAll(() => fetchMock.mockRestore());

  it('tải một lần rồi lấy từ Redis, có xưng tên với OSM', async () => {
    fetchMock.mockResolvedValue(reply());
    const { service } = setup();
    await expect(service.tile(16, 52190, 30781)).resolves.toEqual(png);
    await expect(service.tile(16, 52190, 30781)).resolves.toEqual(png);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://tile.openstreetmap.org/16/52190/30781.png');
    expect(init?.headers).toMatchObject({ 'User-Agent': expect.stringContaining('HomeCare') });
  });

  it.each([
    [
      'ảnh "Access blocked" trả kèm mã 200',
      () => Promise.resolve(reply({ 'x-blocked': 'denied' })),
    ],
    ['lỗi máy chủ bản đồ', () => Promise.resolve(reply({}, 500))],
    ['mất mạng', () => Promise.reject(new Error('offline'))],
  ])('%s: báo 503 và không nhớ lại', async (_, answer) => {
    fetchMock.mockImplementation(answer);
    const { service, redis } = setup();
    await expect(service.tile(16, 1, 1)).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    expect(redis.set).not.toHaveBeenCalled();
  });

  it('nhớ đủ phần của tuần thì vẫn trả ảnh nhưng không ghi thêm vào Redis', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(reply()));
    const { service, redis } = setup(TILES_PER_WEEK - 1);
    await expect(service.tile(16, 1, 1)).resolves.toEqual(png);
    await expect(service.tile(16, 1, 2)).resolves.toEqual(png);
    expect(redis.set).toHaveBeenCalledTimes(1);
  });

  it('không nhớ ảnh to bất thường', async () => {
    const huge = Buffer.alloc(MAX_TILE_BYTES + 1);
    fetchMock.mockResolvedValue(new Response(huge, { headers: { 'content-type': 'image/png' } }));
    const { service, redis } = setup();
    await expect(service.tile(16, 1, 1)).resolves.toHaveLength(huge.length);
    expect(redis.set).not.toHaveBeenCalled();
  });

  it.each([
    [20, 0, 0],
    [-1, 0, 0],
    [2, 4, 0],
    [2, 0, -1],
  ])('từ chối ô không có thật %i/%i/%i mà không gọi ra ngoài', async (z, x, y) => {
    await expect(setup().service.tile(z, x, y)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
