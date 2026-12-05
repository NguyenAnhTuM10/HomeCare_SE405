import { TechnicianDispatchEventsHandler } from './technician-dispatch-events.handler';
import type { AuditService } from '../../common/audit/audit.service';
import type { OutboxService } from '../../common/outbox/outbox.service';
import type { PrismaService } from '../../common/prisma/prisma.service';

const technicianId = '01936b2f-0000-7000-8000-000000000001';

describe('TechnicianDispatchEventsHandler', () => {
  const makeHandler = (profileExists = true, updatedCount = 1) => {
    const tx = {
      technicianProfile: {
        updateMany: jest.fn().mockResolvedValue({ count: updatedCount }),
        findUnique: jest.fn().mockResolvedValue(profileExists ? { userId: technicianId } : null),
      },
      technicianDispatchHistory: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      $transaction: jest.fn((work: (transaction: typeof tx) => unknown) => work(tx)),
    } as unknown as PrismaService;
    const audit = { record: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService;
    const outbox = { enqueue: jest.fn().mockResolvedValue(undefined) } as unknown as OutboxService;
    return {
      handler: new TechnicianDispatchEventsHandler(prisma, audit, outbox),
      prisma,
      tx,
      audit,
      outbox,
    };
  };

  it('records suspension and resume history, audit, and outbox in a transaction', async () => {
    const { handler, prisma, tx, audit, outbox } = makeHandler();
    await handler.suspend({ technicianId, version: 1, reason: 'Review' });
    await handler.resume({ technicianId, version: 2 });

    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(tx.technicianProfile.updateMany).toHaveBeenNthCalledWith(1, {
      where: { userId: technicianId, dispatchVersion: { lt: 1 } },
      data: { dispatchSuspended: true, dispatchVersion: 1 },
    });
    expect(tx.technicianProfile.updateMany).toHaveBeenNthCalledWith(2, {
      where: { userId: technicianId, dispatchVersion: { lt: 2 } },
      data: { dispatchSuspended: false, dispatchVersion: 2 },
    });
    expect(tx.technicianDispatchHistory.create).toHaveBeenCalledTimes(2);
    expect(audit.record).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ action: 'technician.dispatch_suspended' }),
      tx,
    );
    expect(audit.record).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ action: 'technician.dispatch_resumed' }),
      tx,
    );
    expect(outbox.enqueue).toHaveBeenNthCalledWith(
      1,
      tx,
      expect.objectContaining({ type: 'technician.dispatch_availability_changed' }),
    );
    expect(outbox.enqueue).toHaveBeenNthCalledWith(
      2,
      tx,
      expect.objectContaining({ type: 'technician.dispatch_availability_changed' }),
    );
  });

  it('ignores duplicate and stale versions without writing side effects', async () => {
    const { handler, tx, audit, outbox } = makeHandler(true, 0);
    await handler.suspend({ technicianId, version: 1 });

    expect(tx.technicianProfile.findUnique).toHaveBeenCalledWith({
      where: { userId: technicianId },
      select: { userId: true },
    });
    expect(tx.technicianDispatchHistory.create).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });

  it('keeps a missing-profile event retryable', async () => {
    const { handler, tx, audit, outbox } = makeHandler(false, 0);
    await expect(handler.suspend({ technicianId, version: 1 })).rejects.toThrow(
      'Technician profile is not ready for dispatch ledger event',
    );
    expect(tx.technicianDispatchHistory.create).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });

  it('accepts forward-compatible fields but leaves invalid payloads retryable', async () => {
    const compatible = makeHandler();
    await compatible.handler.suspend({ technicianId, version: 1, ledgerReasonCode: 'AUDIT' });
    expect(compatible.tx.technicianDispatchHistory.create).toHaveBeenCalled();

    const invalid = makeHandler();
    const warn = jest.spyOn(invalid.handler['logger'], 'warn').mockImplementation();
    await expect(invalid.handler.suspend({ version: 2 })).rejects.toThrow(
      'Invalid technician dispatch event payload',
    );
    expect(warn).toHaveBeenCalled();
    expect(invalid.prisma.$transaction).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
