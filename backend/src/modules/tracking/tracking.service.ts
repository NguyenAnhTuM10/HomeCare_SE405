import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  customerTrackingSchema,
  liveTechniciansSchema,
  maxArrivalAccuracyMeters,
  ServerEvent,
  technicianJobActionResponseSchema,
  type TechnicianJobLocation,
  type TechnicianLocationEvent,
} from '@homecare/shared';
import Redis from 'ioredis';
import { AppException } from '../../common/http/app.exception';
import { PrismaService, type DbClient } from '../../common/prisma/prisma.service';
import { REDIS } from '../../infra/redis/redis.module';
import { BookingQueryService, BookingTransitionService } from '../booking';
import { RealtimeService } from '../realtime';

const FRESH_MS = 120_000;
// Đồng hồ điện thoại và server hiếm khi khớp từng giây: lệch tới mức này vẫn nhận.
const CLOCK_SKEW_MS = 10_000;
const SAMPLE_MS = 30_000;
const INTERVAL_MS = 5000;
const MAX_MPS = 50;
const ARRIVAL_RADIUS_M = 100;
const ETA_MPS = 25 / 3.6;
type Point = { lat: number; lng: number };
type Fix = Point & {
  accuracy: number | null;
  recordedAt: number;
  receivedAt: number;
  flagged: boolean;
};
type State = { last: Fix; trusted: Fix | null; sampledAt: number };

function reliable(fix: Fix, now: number) {
  return (
    !fix.flagged &&
    fix.accuracy !== null &&
    fix.accuracy <= maxArrivalAccuracyMeters &&
    fix.recordedAt >= now - FRESH_MS
  );
}

function distance(a: Point, b: Point) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((a.lat - b.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((a.lng - b.lng) * rad) / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(Math.min(1, h)));
}

function key(bookingId: string, technicianId: string) {
  return `tracking:${bookingId.toLowerCase()}:${technicianId}`;
}

@Injectable()
export class TrackingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: BookingQueryService,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly realtime: RealtimeService,
    private readonly transitions: BookingTransitionService,
  ) {}

  async live() {
    const jobs = await this.bookings.liveAssignments();
    const assigned = jobs.flatMap((job) =>
      job.technician ? [{ ...job, technician: job.technician }] : [],
    );
    if (!assigned.length) return [];
    const raw = await this.redis
      .mget(...assigned.map((j) => key(j.id, j.technician.userId)))
      .catch(() => {
        throw new AppException(
          'DEPENDENCY_UNAVAILABLE',
          'Không thể tải vị trí',
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      });
    const now = Date.now();
    return liveTechniciansSchema.parse(
      assigned.flatMap(({ code, status, technician }, i) => {
        const value = raw[i];
        if (!value) return [];
        const fix = (JSON.parse(value) as State).last;
        if (!reliable(fix, now)) return [];
        return [
          {
            code,
            status,
            name: technician.user.fullName,
            lat: fix.lat,
            lng: fix.lng,
            recordedAt: new Date(fix.recordedAt).toISOString(),
          },
        ];
      }),
    );
  }

  private async load(
    tx: DbClient,
    bookingId: string,
    technicianId: string,
    now: number,
  ): Promise<State | null> {
    const raw = await this.redis.get(key(bookingId, technicianId));
    if (raw) return JSON.parse(raw) as State;
    const readSample = (trustedOnly: boolean) =>
      tx.locationPing.findFirst({
        where: {
          bookingId,
          technicianId,
          ...(trustedOnly ? { flagged: false } : {}),
          receivedAt: { gte: new Date(now - FRESH_MS) },
        },
        orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
        select: {
          lat: true,
          lng: true,
          accuracy: true,
          recordedAt: true,
          receivedAt: true,
          flagged: true,
        },
      });
    const row = await readSample(false);
    if (!row) return null;
    const toFix = (sample: typeof row): Fix => ({
      ...sample,
      recordedAt: sample.recordedAt.getTime(),
      receivedAt: sample.receivedAt.getTime(),
    });
    const last = toFix(row);
    const reference = last.flagged ? await readSample(true) : row;
    return { last, trusted: reference ? toFix(reference) : null, sampledAt: last.receivedAt };
  }

  async latest(tx: DbClient, bookingId: string, technicianId: string, now: Date) {
    const fix = (await this.load(tx, bookingId, technicianId, now.getTime()))?.last;
    if (!fix || fix.recordedAt < now.getTime() - FRESH_MS) return null;
    return { ...fix, recordedAt: new Date(fix.recordedAt), receivedAt: new Date(fix.receivedAt) };
  }

  async snapshot(id: string, customerId: string) {
    const row = await this.bookings.getCustomerTracking(id, customerId);
    const fix =
      row.status === 'EN_ROUTE' && row.technicianId
        ? await this.latest(this.prisma, id, row.technicianId, new Date())
        : null;
    return customerTrackingSchema.parse({
      code: row.code,
      status: row.status,
      destination: { lat: row.lat, lng: row.lng },
      location:
        fix && !fix.flagged
          ? {
              lat: fix.lat,
              lng: fix.lng,
              validForMs: Math.max(0, fix.recordedAt.getTime() + FRESH_MS - Date.now()),
              at: fix.recordedAt.toISOString(),
              etaSeconds: Math.ceil(distance(fix, row) / ETA_MPS),
            }
          : null,
      history: row.statusHistory.map((h) => ({ status: h.to, at: h.createdAt.toISOString() })),
    });
  }

  async record(technicianId: string, id: string, location: TechnicianJobLocation) {
    // Bound replays and denied requests before they can acquire database locks.
    const attempts = await this.redis.eval(
      "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('PEXPIRE',KEYS[1],ARGV[1]) end; return n",
      1,
      'tracking:attempts:' + technicianId,
      INTERVAL_MS,
    );
    if (Number(attempts) > 10)
      throw new AppException('RATE_LIMITED', 'Gửi vị trí quá nhanh', HttpStatus.TOO_MANY_REQUESTS);
    const { response, event, customerId } = await this.prisma.$transaction(async (tx) => {
      // Booking row lock serializes HTTP and socket writers across replicas and reassignment.
      const booking = await this.bookings.getWorkflowContext(id, tx);
      if (booking.technicianId !== technicianId)
        throw AppException.notFound('Không tìm thấy công việc');
      if (booking.status !== 'EN_ROUTE' && booking.status !== 'IN_PROGRESS')
        throw AppException.conflict(
          'BOOKING_INVALID_TRANSITION',
          'Chỉ có thể gửi vị trí khi đang đến hoặc đang làm việc',
        );
      const { bookingId, customerId, status, version } = booking;
      let response = technicianJobActionResponseSchema.parse({ bookingId, status, version });
      const now = Date.now();
      const measuredAt = Date.parse(location.recordedAt);
      if (!(measuredAt <= now + CLOCK_SKEW_MS && measuredAt >= now - FRESH_MS))
        throw new AppException(
          'LOCATION_TIME_INVALID',
          'Giờ trên điện thoại đang sai. Hãy bật tự động đặt ngày giờ.',
          HttpStatus.BAD_REQUEST,
        );
      // Điện thoại chạy nhanh thì ghi theo giờ server, để không có mốc tương lai làm sai thứ tự và kiểm tốc độ.
      const recordedAt = Math.min(measuredAt, now);
      const prev = await this.load(tx, bookingId, technicianId, now);
      if (prev && recordedAt <= prev.last.recordedAt) return { response, customerId, event: null };
      if (prev && now - prev.last.receivedAt < INTERVAL_MS)
        throw new AppException(
          'RATE_LIMITED',
          'Gửi vị trí quá nhanh',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      const { lat, lng, accuracy } = location;
      const base = prev?.trusted;
      const flagged =
        location.mocked === true ||
        (!!base &&
          distance(base, location) >
            (MAX_MPS * Math.min(recordedAt - base.recordedAt, now - base.receivedAt)) / 1000);
      const last = { lat, lng, accuracy, recordedAt, receivedAt: now, flagged };
      const sample = !prev || now - prev.sampledAt >= SAMPLE_MS;
      if (sample)
        await tx.locationPing.create({
          data: {
            bookingId,
            technicianId,
            ...last,
            recordedAt: new Date(recordedAt),
            receivedAt: new Date(now),
          },
        });
      const meters = distance(location, booking);
      if (
        status === 'EN_ROUTE' &&
        prev &&
        reliable(prev.last, now) &&
        reliable(last, now) &&
        meters <= ARRIVAL_RADIUS_M
      ) {
        const updated = await this.transitions.transition(
          bookingId,
          'ARRIVED',
          { kind: 'SYSTEM' },
          { expectedVersion: version },
          tx,
        );
        response = technicianJobActionResponseSchema.parse({
          bookingId,
          status: updated.status,
          version: updated.version,
        });
      }
      const state: State = {
        last,
        trusted: flagged ? (base ?? null) : last,
        sampledAt: sample ? now : prev.sampledAt,
      };
      await this.redis.set(key(bookingId, technicianId), JSON.stringify(state), 'PX', FRESH_MS);
      const event: TechnicianLocationEvent | null =
        flagged || response.status === 'ARRIVED'
          ? null
          : {
              bookingId,
              lat,
              lng,
              etaSeconds: Math.ceil(meters / ETA_MPS),
              at: new Date(recordedAt).toISOString(),
            };
      return { response, event, customerId };
    });
    if (event) this.realtime.emitToUser(customerId, ServerEvent.TECHNICIAN_LOCATION, event);
    return response;
  }
}
