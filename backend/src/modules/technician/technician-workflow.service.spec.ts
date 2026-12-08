import { Prisma } from '../../generated/prisma/client';
import { technicianJobReportRequestSchema, technicianJobTransitionSchema } from '@homecare/shared';
import type { PrismaService } from '../../common/prisma/prisma.service';
import type { BookingQueryService, BookingTransitionService } from '../booking';
import { TechnicianWorkflowService } from './technician-workflow.service';

const technicianId = '01936b2f-0000-7000-8000-000000000001';
const bookingId = '01936b2f-0000-7000-8000-000000000002';
const photoKeys = {
  beforePhotoKey: `technician-jobs/${technicianId}/${bookingId}/before.jpg`,
  afterPhotoKey: `technician-jobs/${technicianId}/${bookingId}/after.jpg`,
};

type MockTransactionClient = {
  $queryRaw: jest.Mock;
  technicianProfile: { findUnique: jest.Mock };
  dispatchOffer: { findFirst: jest.Mock; updateMany: jest.Mock };
  locationPing: { findFirst: jest.Mock };
  jobReport: { findUnique: jest.Mock; create: jest.Mock };
};

describe('TechnicianWorkflowService', () => {
  let service: TechnicianWorkflowService;
  let tx: MockTransactionClient;
  let prisma: { $transaction: jest.Mock };
  let bookingQuery: { getWorkflowContext: jest.Mock };
  let transitions: {
    transition: jest.Mock;
  };

  beforeEach(() => {
    tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ user_id: technicianId }]),
      technicianProfile: { findUnique: jest.fn().mockResolvedValue({ dispatchSuspended: false }) },
      locationPing: { findFirst: jest.fn().mockResolvedValue(null) },
      dispatchOffer: {
        findFirst: jest.fn().mockResolvedValue({ id: 'offer-id' }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      jobReport: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({
          ...photoKeys,
          note: 'Ghi chú',
          createdAt: new Date('2026-12-01T10:00:00.000Z'),
        }),
      },
    };
    prisma = {
      $transaction: jest.fn((callback: (client: unknown) => unknown) => callback(tx)),
    };
    bookingQuery = {
      getWorkflowContext: jest.fn().mockResolvedValue({
        bookingId,
        technicianId,
        status: 'ASSIGNED',
        serviceDomain: 'CLEANING',
      }),
    };
    transitions = {
      transition: jest.fn().mockResolvedValue({ id: bookingId, status: 'ARRIVED', version: 1 }),
    };
    service = new TechnicianWorkflowService(
      prisma as unknown as PrismaService,
      bookingQuery as unknown as BookingQueryService,
      transitions as unknown as BookingTransitionService,
    );
  });

  it('routes technician status changes through BookingTransitionService and marks manual arrival', async () => {
    bookingQuery.getWorkflowContext.mockResolvedValue({ technicianId, status: 'EN_ROUTE' });
    tx.locationPing.findFirst.mockResolvedValue({
      accuracy: 150,
      flagged: false,
      recordedAt: new Date(),
      receivedAt: new Date(),
    });
    await expect(service.transition(technicianId, bookingId, { to: 'ARRIVED' })).resolves.toEqual({
      bookingId,
      status: 'ARRIVED',
      version: 1,
    });
    expect(transitions.transition).toHaveBeenCalledWith(
      bookingId,
      'ARRIVED',
      { kind: 'TECHNICIAN', id: technicianId },
      { manualArrival: true },
      tx,
    );
  });

  it('locks the technician profile before accepting an offer to serialize against suspension events', async () => {
    transitions.transition.mockResolvedValue({ id: bookingId, status: 'ASSIGNED', version: 1 });
    await expect(service.transition(technicianId, bookingId, { to: 'ASSIGNED' })).resolves.toEqual({
      bookingId,
      status: 'ASSIGNED',
      version: 1,
    });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(bookingQuery.getWorkflowContext).toHaveBeenCalledWith(bookingId, tx);
    expect(tx.dispatchOffer.findFirst).toHaveBeenCalledWith({
      where: { bookingId, technicianId, status: 'PENDING', expiresAt: expect.any(Object) },
      select: { id: true },
    });
    expect(tx.dispatchOffer.updateMany).toHaveBeenCalledTimes(2);
    expect(transitions.transition).toHaveBeenCalledWith(
      bookingId,
      'ASSIGNED',
      { kind: 'TECHNICIAN', id: technicianId },
      { technicianId, dispatchSuspended: false },
      tx,
    );
  });

  it('fails closed for repair work until HC-102 provides a quote decision', async () => {
    bookingQuery.getWorkflowContext.mockResolvedValue({
      bookingId,
      technicianId,
      status: 'ARRIVED',
      serviceDomain: 'REPAIR',
    });
    await service.transition(technicianId, bookingId, { to: 'IN_PROGRESS' });
    expect(transitions.transition).toHaveBeenCalledWith(
      bookingId,
      'IN_PROGRESS',
      { kind: 'TECHNICIAN', id: technicianId },
      { serviceDomain: 'REPAIR', quoteDecided: false },
      tx,
    );
  });

  it('creates one report and transitions to WORK_DONE in the same transaction', async () => {
    bookingQuery.getWorkflowContext.mockResolvedValue({
      bookingId,
      technicianId,
      status: 'IN_PROGRESS',
      serviceDomain: 'CLEANING',
    });
    transitions.transition.mockResolvedValue({ id: bookingId, status: 'WORK_DONE', version: 4 });

    await expect(
      service.submitReport(technicianId, bookingId, { ...photoKeys, note: 'Ghi chú' }),
    ).resolves.toMatchObject({ bookingId, status: 'WORK_DONE', version: 4, ...photoKeys });
    expect(tx.jobReport.create).toHaveBeenCalledWith({
      data: { bookingId, technicianId, ...photoKeys, note: 'Ghi chú' },
    });
    expect(transitions.transition).toHaveBeenCalledWith(
      bookingId,
      'WORK_DONE',
      { kind: 'TECHNICIAN', id: technicianId },
      { photosComplete: true, serviceDomain: 'CLEANING' },
      tx,
    );
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('rejects duplicate reports and does not run another state transition', async () => {
    bookingQuery.getWorkflowContext.mockResolvedValue({
      bookingId,
      technicianId,
      status: 'WORK_DONE',
      serviceDomain: 'CLEANING',
    });
    tx.jobReport.findUnique.mockResolvedValue({ id: 'report-id' });

    await expect(service.submitReport(technicianId, bookingId, photoKeys)).rejects.toMatchObject({
      code: 'TECHNICIAN_REPORT_ALREADY_EXISTS',
    });
    expect(tx.jobReport.create).not.toHaveBeenCalled();
    expect(transitions.transition).not.toHaveBeenCalled();
  });

  it('rejects a report from a technician who does not own the booking', async () => {
    bookingQuery.getWorkflowContext.mockResolvedValue({
      bookingId,
      technicianId: '01936b2f-0000-7000-8000-000000000003',
      status: 'IN_PROGRESS',
      serviceDomain: 'CLEANING',
    });
    await expect(service.submitReport(technicianId, bookingId, photoKeys)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(tx.jobReport.create).not.toHaveBeenCalled();
  });

  it('maps a concurrent unique booking report insert to an idempotent conflict', async () => {
    bookingQuery.getWorkflowContext.mockResolvedValue({
      bookingId,
      technicianId,
      status: 'IN_PROGRESS',
      serviceDomain: 'CLEANING',
    });
    tx.jobReport.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    await expect(service.submitReport(technicianId, bookingId, photoKeys)).rejects.toMatchObject({
      code: 'TECHNICIAN_REPORT_ALREADY_EXISTS',
    });
    expect(transitions.transition).not.toHaveBeenCalled();
  });
});

describe('technician workflow request contracts', () => {
  it('requires two different object keys and rejects unexpected fields', () => {
    expect(technicianJobReportRequestSchema.safeParse(photoKeys).success).toBe(true);
    expect(
      technicianJobReportRequestSchema.safeParse({
        ...photoKeys,
        afterPhotoKey: photoKeys.beforePhotoKey,
      }).success,
    ).toBe(false);
    expect(
      technicianJobReportRequestSchema.safeParse({ ...photoKeys, phone: '0900000000' }).success,
    ).toBe(false);
    expect(
      technicianJobReportRequestSchema.safeParse({
        ...photoKeys,
        beforePhotoKey: 'https://storage/photo.jpg',
      }).success,
    ).toBe(false);
  });

  it('accepts only declared technician transitions and requires state-specific reasons', () => {
    expect(technicianJobTransitionSchema.safeParse({ to: 'ARRIVED' }).success).toBe(true);
    expect(technicianJobTransitionSchema.safeParse({ to: 'WORK_DONE' }).success).toBe(false);
    expect(technicianJobTransitionSchema.safeParse({ to: 'PENDING_DISPATCH' }).success).toBe(false);
    expect(
      technicianJobTransitionSchema.safeParse({
        to: 'PENDING_DISPATCH',
        reason: 'Không thể nhận việc',
      }).success,
    ).toBe(true);
    expect(
      technicianJobTransitionSchema.safeParse({
        to: 'CANCELLED',
        cancelReasonCode: 'CUSTOMER_NO_SHOW',
      }).success,
    ).toBe(true);
    expect(
      technicianJobTransitionSchema.safeParse({ to: 'ARRIVED', manualArrival: false }).success,
    ).toBe(false);
  });
});
