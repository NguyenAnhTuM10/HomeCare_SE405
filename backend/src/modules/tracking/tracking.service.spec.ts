import type Redis from 'ioredis';
import type { PrismaService } from '../../common/prisma/prisma.service';
import type { BookingQueryService, BookingTransitionService } from '../booking';
import type { RealtimeService } from '../realtime';
import { TrackingService } from './tracking.service';

function setup() {
  const locationPing = { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn() };
  const tx = { locationPing };
  const prisma = { $transaction: (fn: (client: typeof tx) => unknown) => fn(tx) };
  const booking = {
    bookingId: '01936b2f-0000-7000-8000-000000000002',
    technicianId: 'tech',
    customerId: 'customer',
    lat: 0,
    lng: 0,
    status: 'EN_ROUTE',
    version: 1,
  };
  let cache: string | null = null;
  const redis = {
    eval: jest.fn().mockResolvedValue(1),
    get: () => cache,
    set: jest.fn((_key: string, value: string) => {
      cache = value;
    }),
  };
  const emitToUser = jest.fn();
  const transition = jest.fn().mockResolvedValue({ status: 'ARRIVED', version: 2 });
  const service = new TrackingService(
    prisma as unknown as PrismaService,
    {
      getWorkflowContext: () => booking,
      getCustomerTracking: () => ({ ...booking, code: 'HC', statusHistory: [] }),
    } as unknown as BookingQueryService,
    redis as unknown as Redis,
    { emitToUser } as unknown as RealtimeService,
    { transition } as unknown as BookingTransitionService,
  );
  const send = (lat: number, mocked = false, tech = 'tech', accuracy: number | null = 10) =>
    service.record(tech, booking.bookingId, {
      lat,
      lng: 0,
      accuracy,
      mocked,
      recordedAt: new Date().toISOString(),
    });
  return { transition, tx, service, booking, send, locationPing, emitToUser, redis };
}
describe('tracking', () => {
  it('arrives on entry between samples via the locked transaction', async () => {
    const { send, transition, booking, tx, emitToUser, locationPing } = setup();
    await send(0.001);
    expect(transition).not.toHaveBeenCalled();
    jest.advanceTimersByTime(5000);
    await expect(send(0.00089)).resolves.toMatchObject({ status: 'ARRIVED', version: 2 });
    expect(transition).toHaveBeenCalledWith(
      booking.bookingId,
      'ARRIVED',
      { kind: 'SYSTEM' },
      { expectedVersion: 1 },
      tx,
    );
    booking.status = 'IN_PROGRESS';
    await expect(send(0.00089)).resolves.toMatchObject({ status: 'IN_PROGRESS' });
    expect(transition).toHaveBeenCalledTimes(1);
    expect(locationPing.create).toHaveBeenCalledTimes(1);
    expect(emitToUser).toHaveBeenCalledTimes(1);
  });
  it.each([null, 101])('ignores unreliable fixes with accuracy %s', async (accuracy) => {
    const { send, transition } = setup();
    await send(0);
    jest.advanceTimersByTime(5000);
    await send(0, false, 'tech', accuracy);
    jest.advanceTimersByTime(5000);
    await send(0);
    jest.advanceTimersByTime(5000);
    await send(0, true);
    expect(transition).not.toHaveBeenCalled();
  });
  it('requires fresh evidence and stays outside at 101 m', async () => {
    const { send, transition } = setup();
    await send(0);
    jest.advanceTimersByTime(5000);
    await send(0.00091);
    jest.advanceTimersByTime(120001);
    await send(0);
    expect(transition).not.toHaveBeenCalled();
  });
  it.each(['ARRIVED', 'WORK_DONE', 'CANCELLED'])('rejects GPS during %s', async (status) => {
    const { booking, send, redis } = setup();
    booking.status = status;
    await expect(send(0)).rejects.toMatchObject({ code: 'BOOKING_INVALID_TRANSITION' });
    expect(redis.set).not.toHaveBeenCalled();
  });
  it('publishes an in-progress fix to the booking customer', async () => {
    const { booking, send, emitToUser } = setup();
    booking.status = 'IN_PROGRESS';
    await send(0);
    expect(emitToUser.mock.calls[0][0]).toBe(booking.customerId);
  });
  it('HC-49 hides flagged, expired and post-arrival positions', async () => {
    const { send, service, booking } = setup();
    const read = () => service.snapshot(booking.bookingId, booking.customerId);
    await send(0);
    expect((await read()).location).toMatchObject({ etaSeconds: 0, lat: 0 });
    booking.status = 'ARRIVED';
    expect((await read()).location).toBeNull();
    booking.status = 'EN_ROUTE';
    jest.advanceTimersByTime(120001);
    expect((await read()).location).toBeNull();
    await send(0, true);
    expect((await read()).location).toBeNull();
  });
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });
  it('rejects another technician before touching GPS', async () => {
    const { send, redis } = setup();
    await expect(send(0, false, 'other')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(redis.set).not.toHaveBeenCalled();
  });
  it.each([1_000, 10_000])(
    'nhận vị trí nhanh hơn server %i ms, ghi theo giờ server',
    async (ahead) => {
      const { service, booking, locationPing, emitToUser, send } = setup();
      const now = new Date();
      await service.record('tech', booking.bookingId, {
        lat: 0.01,
        lng: 0,
        accuracy: 10,
        recordedAt: new Date(now.getTime() + ahead).toISOString(),
      });
      expect(locationPing.create.mock.calls[0][0].data).toMatchObject({
        recordedAt: now,
        flagged: false,
      });
      expect(emitToUser).toHaveBeenCalledTimes(1);
      // Vị trí kế tiếp đúng giờ không bị coi là cũ hơn vị trí vừa rồi.
      jest.advanceTimersByTime(5000);
      await send(0.0101);
      expect(emitToUser).toHaveBeenCalledTimes(2);
    },
  );
  it.each([10_001, -120_001])('từ chối và nói rõ khi giờ lệch %i ms', async (offset) => {
    const { service, booking, redis } = setup();
    const recordedAt = new Date(Date.now() + offset).toISOString();
    await expect(
      service.record('tech', booking.bookingId, { lat: 0, lng: 0, accuracy: 10, recordedAt }),
    ).rejects.toMatchObject({ code: 'LOCATION_TIME_INVALID' });
    expect(redis.set).not.toHaveBeenCalled();
  });
  it('limits attempts before looking up a booking', async () => {
    const { send, redis } = setup();
    redis.eval.mockResolvedValue(11);
    await expect(send(0, false, 'other')).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  });
  it('recovers the trusted baseline behind a flagged sample after cache loss', async () => {
    const { send, locationPing, emitToUser } = setup();
    const sample = (age: number, lat: number, flagged: boolean) => ({
      lat,
      lng: 0,
      accuracy: 10,
      flagged,
      recordedAt: new Date(Date.now() - age),
      receivedAt: new Date(Date.now() - age),
    });
    locationPing.findFirst
      .mockResolvedValueOnce(sample(30000, 1, true))
      .mockResolvedValueOnce(sample(60000, 0, false));
    await send(1);
    expect(emitToUser).not.toHaveBeenCalled();
    expect(locationPing.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ flagged: true }),
    });
  });
  it('samples on server time, retaining only trusted fixes as speed references', async () => {
    const { send, locationPing, emitToUser, redis } = setup();
    await send(0.01);
    expect(emitToUser).toHaveBeenCalledWith(
      'customer',
      'technician.location',
      expect.objectContaining({ etaSeconds: 161 }),
    );
    jest.advanceTimersByTime(4999);
    await expect(send(0.01)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    jest.advanceTimersByTime(1);
    await send(1);

    jest.advanceTimersByTime(5000);
    await send(1);
    jest.advanceTimersByTime(5000);
    await send(0.01, true);
    expect(emitToUser).toHaveBeenCalledTimes(1);
    expect(redis.set).toHaveBeenCalledTimes(4);
    jest.advanceTimersByTime(14999);
    await send(0.011);
    expect(locationPing.create).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(5000);
    await send(0.012);
    expect(locationPing.create).toHaveBeenCalledTimes(2);
    expect(emitToUser).toHaveBeenCalledTimes(3);
  });
});
