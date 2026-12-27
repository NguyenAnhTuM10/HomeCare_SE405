/**
 * Lấy ô bản đồ OpenStreetMap hộ app và nhớ trong Redis.
 * Vì sao đi qua server: trên điện thoại thật có mạng không mở được máy chủ bản đồ nên khung theo dõi thợ trống trơn,
 * trong khi server mình thì mở được. Nhớ 7 ngày cũng đúng điều khoản của OSM: nhiều máy xem một chỗ chỉ tải một lần.
 */
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import { AppException } from '../../common/http/app.exception';
import { REDIS } from '../../infra/redis/redis.module';

export const MAP_MAX_ZOOM = 19;
export const TILE_CACHE_SECONDS = 7 * 24 * 60 * 60;
/**
 * Trần dung lượng: Redis này còn giữ phiên đăng nhập và hàng đợi, không được để ô bản đồ lấp đầy. Mỗi tuần nhớ tối đa
 * chừng này ô; quá thì vẫn trả ảnh nhưng không nhớ. Hai tuần gối nhau: 4.000 ô x 64 KB, xấu nhất 256 MB, thường khoảng 60 MB.
 */
export const TILES_PER_WEEK = 2000;
export const MAX_TILE_BYTES = 64 * 1024;
const TIMEOUT_MS = 6000;
// OSM chặn chương trình không xưng tên.
const USER_AGENT = 'HomeCare-SE405/1.0 (https://github.com/NguyenAnhTuM10/HomeCare_SE405)';

@Injectable()
export class MapTileService {
  private readonly logger = new Logger(MapTileService.name);

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async tile(z: number, x: number, y: number): Promise<Buffer> {
    // Chỉ nhận ô có thật trên bản đồ: địa chỉ gửi đi luôn do server ghép từ ba số này.
    const count = 2 ** z;
    if (z < 0 || z > MAP_MAX_ZOOM || x < 0 || y < 0 || x >= count || y >= count)
      throw AppException.notFound('Không có ô bản đồ này');
    const key = `map:tile:${z}:${x}:${y}`;
    const cached = await this.redis.getBuffer(key).catch(() => null);
    if (cached) return cached;
    const image = await this.download(`${z}/${x}/${y}`);
    // Redis lỗi hoặc hết phần thì vẫn trả ảnh, lần sau tải lại.
    await this.remember(key, image).catch(() => undefined);
    return image;
  }

  private async remember(key: string, image: Buffer) {
    if (image.length > MAX_TILE_BYTES) return;
    // Đếm trước rồi mới ghi, nên nhiều máy chủ cùng lúc cũng không vượt trần.
    const week = `map:tile:count:${Math.floor(Date.now() / 1000 / TILE_CACHE_SECONDS)}`;
    const count = await this.redis.incr(week);
    if (count === 1) await this.redis.expire(week, TILE_CACHE_SECONDS);
    if (count <= TILES_PER_WEEK) await this.redis.set(key, image, 'EX', TILE_CACHE_SECONDS);
  }

  private async download(path: string): Promise<Buffer> {
    try {
      const response = await fetch(`https://tile.openstreetmap.org/${path}.png`, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      // Khi chặn, OSM vẫn trả 200 kèm ảnh "Access blocked" và header này. Không được nhớ ảnh đó.
      const blocked = response.headers.get('x-blocked');
      if (response.ok && !blocked && response.headers.get('content-type') === 'image/png')
        return Buffer.from(await response.arrayBuffer());
      this.logger.warn({ status: response.status, blocked: !!blocked }, 'OSM không trả ô bản đồ');
    } catch (error) {
      this.logger.warn(
        { errorType: error instanceof Error ? error.name : 'Unknown' },
        'Không tải được ô bản đồ',
      );
    }
    throw new AppException(
      'DEPENDENCY_UNAVAILABLE',
      'Chưa tải được bản đồ',
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }
}
