import { randomUUID } from 'node:crypto';
import type { Job, Queue } from 'bullmq';
import type { PrismaService } from '../../common/prisma/prisma.service';
import type { BookingTransitionService } from '../booking';
import type { AppConfig } from '../../common/config/app-config';
import type { DispatchHandler } from './dispatch.handler';
import { DispatchProcessor } from './dispatch.processor';

it('prioritizes technician drops and ignores other status changes', async () => {
  const add = jest.fn().mockResolvedValue({ id: 'test' });
  const dispatch = jest.fn();
  const processor = new DispatchProcessor(
    { name: 'dispatch', add } as unknown as Queue,
    { dispatch } as unknown as DispatchHandler,
    {} as PrismaService,
    {} as BookingTransitionService,
    {} as AppConfig,
  );
  const bookingId = randomUUID(),
    actorId = randomUUID();
  const event = {
    bookingId,
    actorId,
    from: 'ASSIGNED',
    to: 'PENDING_DISPATCH',
    version: 2,
    actorRole: 'TECHNICIAN',
    technicianId: null,
    customerId: randomUUID(),
  };
  await processor.dropped({ ...event, to: 'EN_ROUTE' });
  expect(add).not.toHaveBeenCalled();
  await processor.dropped(event);
  const data = { kind: 'redispatch', bookingId, version: 2, droppedBy: actorId };
  expect(add).toHaveBeenCalledWith('dispatch.run', data, {
    jobId: 'redispatch.' + bookingId + '.2',
    priority: 1,
  });
  await processor.process({ name: 'dispatch.run', data, attemptsMade: 0 } as Job);
  expect(dispatch).toHaveBeenCalledWith(bookingId, 2, actorId);
});
