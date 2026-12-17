import { Inject, Injectable, Logger } from '@nestjs/common';
import type { RecommendationWeather } from '@homecare/shared';
import type Redis from 'ioredis';
import { REDIS } from '../../../infra/redis/redis.module';

const OPEN_METEO_URL = 'https://api.open-meteo.com/v1/forecast';
const CACHE_TTL_SECONDS = 30 * 60;
const TIMEOUT_MS = 1_500;

interface OpenMeteoResponse {
  current?: {
    temperature_2m?: number;
    precipitation?: number;
    weather_code?: number;
  };
}

/**
 * HC-43: thời tiết hiện tại từ Open-Meteo (không cần API key). Kết quả cache ở Redis theo ô lưới
 * 2 chữ số thập phân (~1 km) để nhiều replica dùng chung và không gọi nhà cung cấp cho mọi request.
 * Mọi lỗi mạng/parse đều trả null: gợi ý vẫn chạy, chỉ mất yếu tố thời tiết.
 */
@Injectable()
export class WeatherService {
  private readonly logger = new Logger(WeatherService.name);

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async getCurrent(lat: number, lng: number): Promise<RecommendationWeather | null> {
    const cacheKey = `recommendation:weather:${lat.toFixed(2)}:${lng.toFixed(2)}`;
    const cached = await this.readCache(cacheKey);
    if (cached) return cached;

    try {
      const url = new URL(OPEN_METEO_URL);
      url.searchParams.set('latitude', lat.toFixed(3));
      url.searchParams.set('longitude', lng.toFixed(3));
      url.searchParams.set('current', 'temperature_2m,precipitation,weather_code');
      url.searchParams.set('timezone', 'Asia/Bangkok');
      const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!response.ok) return null;
      const body = (await response.json()) as OpenMeteoResponse;
      const temperatureC = body.current?.temperature_2m;
      const precipitationMm = body.current?.precipitation;
      const weatherCode = body.current?.weather_code;
      if (
        typeof temperatureC !== 'number' ||
        typeof precipitationMm !== 'number' ||
        typeof weatherCode !== 'number'
      ) {
        return null;
      }
      const weather: RecommendationWeather = {
        temperatureC,
        precipitationMm,
        weatherCode,
        description: describeWeather(weatherCode),
      };
      await this.writeCache(cacheKey, weather);
      return weather;
    } catch (error) {
      this.logger.warn(
        { err: error },
        'Open-Meteo unavailable; recommendations continue without weather',
      );
      return null;
    }
  }

  private async readCache(key: string): Promise<RecommendationWeather | null> {
    try {
      const value = await this.redis.get(key);
      if (!value) return null;
      const parsed = JSON.parse(value) as Partial<RecommendationWeather>;
      if (
        typeof parsed.temperatureC !== 'number' ||
        typeof parsed.precipitationMm !== 'number' ||
        typeof parsed.weatherCode !== 'number' ||
        typeof parsed.description !== 'string'
      ) {
        return null;
      }
      return parsed as RecommendationWeather;
    } catch {
      return null;
    }
  }

  private async writeCache(key: string, weather: RecommendationWeather): Promise<void> {
    try {
      await this.redis.set(key, JSON.stringify(weather), 'EX', CACHE_TTL_SECONDS);
    } catch {
      // Cache là tối ưu, không phải điều kiện đúng.
    }
  }
}

export function describeWeather(code: number): string {
  if (code === 0) return 'Trời quang';
  if (code <= 3) return 'Có mây';
  if (code === 45 || code === 48) return 'Sương mù';
  if (code >= 51 && code <= 57) return 'Mưa phùn';
  if (code >= 61 && code <= 67) return 'Mưa';
  if (code >= 80 && code <= 82) return 'Mưa rào';
  if (code >= 95) return 'Dông';
  return 'Thời tiết';
}
