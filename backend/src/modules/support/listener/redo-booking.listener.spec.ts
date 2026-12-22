import type { PrismaService } from '../../../common/prisma/prisma.service';
import type { BookingWarrantyService } from '../../booking';
import { RedoBookingListener } from './redo-booking.listener';

const event = (outcome: string) => ({
  bookingId: '0193d7a4-0000-7000-8000-0000000000aa',
  disputeId: '0193d7a4-0000-7000-8000-0000000000bb',
  occurredAt: '2026-12-22T04:00:00.000Z',
  outcome,
});

describe('RedoBookingListener (HC-119)', () => {
  const tx = {};
  const createRedo = jest.fn();
  const listener = new RedoBookingListener(
    { $transaction: (run: (client: unknown) => unknown) => run(tx) } as unknown as PrismaService,
    { createRedo } as unknown as BookingWarrantyService,
  );

  beforeEach(() => createRedo.mockReset().mockResolvedValue({}));

  it('creates the redo of the disputed booking inside a transaction', async () => {
    await listener.onDisputeResolved(event('REDO'));

    expect(createRedo).toHaveBeenCalledTimes(1);
    expect(createRedo).toHaveBeenCalledWith(
      { disputeId: event('REDO').disputeId, parentBookingId: event('REDO').bookingId },
      tx,
    );
  });

  it.each(['REFUND', 'REJECTED', 'NO_ACTION'])('ignores outcome %s', async (outcome) => {
    await listener.onDisputeResolved(event(outcome));

    expect(createRedo).not.toHaveBeenCalled();
  });

  it('lets errors reach the relay, so the event is delivered again', async () => {
    createRedo.mockRejectedValue(new Error('db down'));

    await expect(listener.onDisputeResolved(event('REDO'))).rejects.toThrow('db down');
    await expect(listener.onDisputeResolved({ outcome: 'REDO' })).rejects.toThrow();
  });
});
