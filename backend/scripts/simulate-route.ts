import { setTimeout as sleep } from 'node:timers/promises';
import {
  technicianJobActionResponseSchema,
  technicianJobLocationSchema,
  technicianJobSchema,
  technicianRouteSchema,
} from '@homecare/shared';
import { AppException } from '../src/common/http/app.exception';

type Point = { lat: number; lng: number };

// Keep each step below 40 m, including when crossing a waypoint.
export function* interpolate(points: Point[]) {
  yield points[0];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i];
    const steps = Math.max(1, Math.ceil((Math.hypot(b.lat - a.lat, b.lng - a.lng) * 112000) / 40));
    for (let j = 1; j <= steps; j++) {
      yield {
        lat: a.lat + ((b.lat - a.lat) * j) / steps,
        lng: a.lng + ((b.lng - a.lng) * j) / steps,
      };
    }
  }
}

export async function simulateRoute(input: unknown, token: string, port = 4000) {
  const route = technicianRouteSchema.safeParse(input);
  if (process.env.NODE_ENV === 'production') throw AppException.forbidden();
  if (!token) throw AppException.unauthenticated('Thiếu DEMO_TOKEN');
  if (!route.success || !Number.isInteger(port) || port < 1 || port > 65535)
    throw new AppException('VALIDATION_FAILED', 'Kiểm tra bookingId, points và PORT', 400);
  const { bookingId, points } = route.data;
  const url = 'http://127.0.0.1:' + port + '/api/v1/technician/jobs/' + bookingId;
  async function request(body?: string): Promise<unknown> {
    const res = await fetch(body ? url + '/location' : url, {
      method: body ? 'POST' : 'GET',
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    });
    if (res.status === 401) throw AppException.unauthenticated();
    if (res.status === 403) throw AppException.forbidden();
    if (res.status === 404) throw AppException.notFound('Không tìm thấy công việc');
    if (res.status === 429) throw new AppException('RATE_LIMITED', 'Tắt GPS khác và thử lại', 429);
    if (res.status === 409)
      throw AppException.conflict('BOOKING_INVALID_TRANSITION', 'Trạng thái không phù hợp');
    if (!res.ok) throw new AppException('INTERNAL', 'API trả lỗi HTTP ' + res.status, res.status);
    return res.json();
  }
  let count = 0;
  for (const point of interpolate(points)) {
    if (count) await sleep(5500);
    const job = technicianJobSchema.parse(await request());
    if (job.status !== 'EN_ROUTE')
      throw AppException.conflict('BOOKING_INVALID_TRANSITION', 'Đơn phải đang EN_ROUTE');
    const fix = technicianJobLocationSchema.parse({
      ...point,
      accuracy: 10,
      recordedAt: new Date().toISOString(),
    });
    const result = technicianJobActionResponseSchema.parse(await request(JSON.stringify(fix)));
    process.stdout.write(`${++count} ${result.status}\n`);
    if (result.status !== 'EN_ROUTE') return result.status;
  }
  return 'EN_ROUTE';
}
