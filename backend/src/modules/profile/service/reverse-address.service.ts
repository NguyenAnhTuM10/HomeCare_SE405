/**
 * Layer service: tra địa chỉ từ tọa độ qua OpenStreetMap Nominatim (đợt 1, B1).
 * Do CustomerProfileController gọi. Lỗi hay chậm đều trả các ô `null`, không ném lỗi.
 * Không ghi tọa độ vào log và không gửi thông tin khách ra ngoài.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AddressSuggestion, ReverseAddressQuery } from '@homecare/shared';
import Redis from 'ioredis';
import { REDIS } from '../../../infra/redis/redis.module';
import { emptySuggestion, toAddressSuggestion } from '../domain/reverse-address';

const ENDPOINT = 'https://nominatim.openstreetmap.org/reverse';
const USER_AGENT = 'HomeCare/1.0';
const TIMEOUT_MS = 4000;
const CACHE_SECONDS = 24 * 60 * 60;
// Điều khoản Nominatim: tối đa 1 lượt/giây, tính chung cho mọi replica nên khóa nằm ở Redis.
const SLOT_KEY = 'geo:reverse:slot';
const SLOT_MS = 1000;
const SLOT_WAIT_MS = 2000;
const SLOT_POLL_MS = 200;

@Injectable()
export class ReverseAddressService {
  private readonly logger = new Logger(ReverseAddressService.name);

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async lookup(query: ReverseAddressQuery): Promise<AddressSuggestion> {
    // Làm tròn 4 số lẻ (~11 m): vừa làm khóa nhớ đệm, vừa không gửi tọa độ chính xác hơn mức cần.
    const point = { lat: Number(query.lat.toFixed(4)), lng: Number(query.lng.toFixed(4)) };
    const cacheKey = `geo:reverse:${point.lat}:${point.lng}`;
    try {
      const cached = await this.redis.get(cacheKey);
      if (cached) return JSON.parse(cached) as AddressSuggestion;
      if (!(await this.takeSlot())) return emptySuggestion();

      const params = new URLSearchParams({
        format: 'jsonv2',
        zoom: '18',
        addressdetails: '1',
        'accept-language': 'vi',
        lat: String(point.lat),
        lon: String(point.lng),
      });
      const response = await fetch(`${ENDPOINT}?${params.toString()}`, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) return emptySuggestion();
      const suggestion = toAddressSuggestion(await response.json(), point);
      // Câu trả lời lỗi không được nhớ, để lần sau còn thử lại.
      if (!suggestion) return emptySuggestion();
      await this.redis.set(cacheKey, JSON.stringify(suggestion), 'EX', CACHE_SECONDS);
      return suggestion;
    } catch {
      // Chỉ ghi sự kiện, không ghi lỗi gốc vì có thể kèm URL chứa tọa độ.
      this.logger.warn('Không tra được địa chỉ từ bản đồ');
      return emptySuggestion();
    }
  }

  private async takeSlot(): Promise<boolean> {
    for (let waited = 0; ; waited += SLOT_POLL_MS) {
      if (await this.redis.set(SLOT_KEY, '1', 'PX', SLOT_MS, 'NX')) return true;
      if (waited >= SLOT_WAIT_MS) return false;
      await new Promise((resolve) => setTimeout(resolve, SLOT_POLL_MS));
    }
  }
}
