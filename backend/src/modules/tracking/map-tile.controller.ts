// GET /map/tiles/:z/:x/:y: ô bản đồ cho màn theo dõi thợ và chọn địa chỉ. Ai đăng nhập cũng xem được, dữ liệu công khai.
import { Controller, Get, Param, ParseIntPipe, StreamableFile } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Authenticated } from '../../common/http/authenticated.decorator';
import { CachedMedia } from '../../common/http/cached-media.decorator';
import { MapTileService, TILE_CACHE_SECONDS } from './map-tile.service';

@Controller('map/tiles')
export class MapTileController {
  constructor(private readonly tiles: MapTileService) {}

  @Get(':z/:x/:y')
  @Authenticated()
  // Chặt hơn ảnh thường: ô bản đồ được nhớ trong Redis, tải ồ ạt sẽ chiếm bộ nhớ. Một màn chỉ cần khoảng 6 đến 12 ô.
  @Throttle({ default: { limit: 300, ttl: 60_000 } })
  @CachedMedia(TILE_CACHE_SECONDS)
  async tile(
    @Param('z', ParseIntPipe) z: number,
    @Param('x', ParseIntPipe) x: number,
    @Param('y', ParseIntPipe) y: number,
  ) {
    return new StreamableFile(await this.tiles.tile(z, x, y), { type: 'image/png' });
  }
}
