import type Redis from 'ioredis';
import type { PrismaService } from '../../common/prisma/prisma.service';
import type { BookingQueryService } from '../booking';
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
  const service = new TrackingService(
    prisma as unknown as PrismaService,
    {
      getWorkflowContext: () => booking,
      getCustomerTracking: () => ({ ...booking, code: 'HC', statusHistory: [] }),
    } as unknown as BookingQueryService,
    redis as unknown as Redis,
    { emitToUser } as unknown as RealtimeService,
  );
  const send = (lat: number, mocked = false, tech = 'tech') =>
    service.record(tech, booking.bookingId, {
      lat,
      lng: 0,
      accuracy: 10,
      mocked,
      recordedAt: new Date().toISOString(),
    });
  return { service, booking, send, locationPing, emitToUser, redis };
}
describe('tracking', () => {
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
