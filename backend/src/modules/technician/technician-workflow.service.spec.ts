// Unit test của workflow KTV: kiểm ngữ cảnh chuyển trạng thái mà service gửi cho booking.
// Spec resale §6.1 yêu cầu phiếu kiểm định bên cạnh ảnh trước/sau khi báo xong.
import type { TrackingService } from '../tracking';
import { Prisma } from '../../generated/prisma/client';
import sharp from 'sharp';
import { technicianJobReportRequestSchema, technicianJobTransitionSchema } from '@homecare/shared';
import type { PrismaService } from '../../common/prisma/prisma.service';
import type { BookingQueryService, BookingTransitionService } from '../booking';
import type { StorageService } from '../../infra/storage';
import type { ChatContactService } from '../support';
import type { ResaleInspectionService } from '../resale';
import { TechnicianWorkflowService } from './technician-workflow.service';

const technicianId = '01936b2f-0000-7000-8000-000000000001';
const bookingId = '01936b2f-0000-7000-8000-000000000002';
const photoKeys = {
  beforePhotoKey: `technician-jobs/${technicianId}/${bookingId}/0/before/01936b2f-0000-4000-8000-000000000003`,
  afterPhotoKey: `technician-jobs/${technicianId}/${bookingId}/0/after/01936b2f-0000-4000-8000-000000000004`,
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
  let inspections: { hasReport: jest.Mock };
  let storage: {
    head: jest.Mock;
    signUpload: jest.Mock;
    assertUploadSignature: jest.Mock;
    putOnce: jest.Mock;
  };
  let transitions: {
    transition: jest.Mock;
  };

  beforeEach(() => {
    tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ user_id: technicianId }]),
      technicianProfile: {
        findUnique: jest.fn().mockResolvedValue({ dispatchSuspended: false, isOnline: true }),
      },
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
        version: 0,
      }),
    };
    transitions = {
      transition: jest.fn().mockResolvedValue({ id: bookingId, status: 'ARRIVED', version: 1 }),
    };
    storage = {
      head: jest.fn().mockResolvedValue({ size: 100, contentType: 'image/jpeg' }),
      signUpload: jest.fn().mockReturnValue('a'.repeat(64)),
      assertUploadSignature: jest.fn(),
      putOnce: jest.fn(),
    };
    inspections = { hasReport: jest.fn() };
    service = new TechnicianWorkflowService(
      prisma as unknown as PrismaService,
      bookingQuery as unknown as BookingQueryService,
      transitions as unknown as BookingTransitionService,
      storage as unknown as StorageService,
      { latestTechnicianContact: jest.fn() } as unknown as ChatContactService,
      { latest: tx.locationPing.findFirst } as unknown as TrackingService,
      inspections as unknown as ResaleInspectionService,
    );
  });

  it('hides onsite evidence from another technician', async () => {
    await expect(service.onsite('other', bookingId)).rejects.toMatchObject({ status: 404 });
  });
  it('trả báo giá kiểm định và chờ quyết định với repair=false', async () => {
    const pending: { id: string; approved: boolean | null; amount: number } = {
      id: 'quote',
      approved: null,
      amount: 300_000,
    };
    const decided = { ...pending, approved: true };
    bookingQuery.getWorkflowContext.mockResolvedValue({
      technicianId,
      status: 'IN_PROGRESS',
      serviceDomain: 'INSPECTION',
    });
    const onsite = jest.fn((_id, repair, _contact, _tx, inspection) => ({
      repair,
      quote: inspection ? pending : null,
      canReportNoShow: false,
    }));
    const waitForDecision = jest.fn(() => {
      onsite.mockReturnValue({ repair: false, quote: decided, canReportNoShow: false });
    });
    Object.assign(bookingQuery, { onsite, waitForDecision });
    await expect(service.onsite(technicianId, bookingId, 'quote')).resolves.toMatchObject({
      repair: false,
      quote: decided,
    });
    expect(waitForDecision).toHaveBeenCalledWith('quote', bookingId);
  });
  it('refuses to issue a photo URL when the technician does not own the booking', async () => {
    await expect(
      service.issueReportPhoto('other', bookingId, { phase: 'before' }),
    ).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(storage.signUpload).not.toHaveBeenCalled();
  });

  it('rejects an upload after the job leaves IN_PROGRESS', async () => {
    bookingQuery.getWorkflowContext.mockResolvedValue({
      technicianId,
      status: 'WORK_DONE',
      version: 1,
    });
    await expect(
      service.uploadReportPhoto(
        technicianId,
        bookingId,
        'photo-id',
        {
          phase: 'before',
          expiresAt: Date.now() + 1000,
          signature: 'a'.repeat(64),
        },
        {
          buffer: Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=',
            'base64',
          ),
        },
      ),
    ).rejects.toMatchObject({
      code: 'BOOKING_INVALID_TRANSITION',
    });
    expect(storage.putOnce).not.toHaveBeenCalled();
  });

  it('leaves the report and booking unchanged when a photo is absent', async () => {
    bookingQuery.getWorkflowContext.mockResolvedValue({
      technicianId,
      status: 'IN_PROGRESS',
      version: 0,
    });
    storage.head.mockResolvedValueOnce(null);
    await expect(service.submitReport(technicianId, bookingId, photoKeys)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    expect(tx.jobReport.create).not.toHaveBeenCalled();
    expect(transitions.transition).not.toHaveBeenCalled();
  });

  it('writes outside the transaction and rejects a PUT that races a booking version change', async () => {
    const active = { technicianId, status: 'IN_PROGRESS', version: 0 };
    bookingQuery.getWorkflowContext.mockResolvedValue(active);
    storage.putOnce.mockImplementation(async () => {
      bookingQuery.getWorkflowContext.mockResolvedValue({ ...active, version: 1 });
    });
    const buffer = await sharp({
      create: { width: 2, height: 2, channels: 3, background: 'white' },
    })
      .png()
      .toBuffer();
    const photoId = photoKeys.beforePhotoKey.split('/').pop()!;

    await expect(
      service.uploadReportPhoto(
        technicianId,
        bookingId,
        photoId,
        {
          phase: 'before',
          expiresAt: Date.now() + 60_000,
          signature: 'a'.repeat(64),
        },
        { buffer },
      ),
    ).rejects.toMatchObject({ code: 'BOOKING_VERSION_CONFLICT' });
    expect(storage.putOnce).toHaveBeenCalledWith(photoKeys.beforePhotoKey, 'image/png', buffer);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(bookingQuery.getWorkflowContext.mock.calls).toEqual(
      Array.from({ length: 3 }, () => [bookingId, prisma, { lock: false }]),
    );

    await expect(service.submitReport(technicianId, bookingId, photoKeys)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    expect(storage.head).not.toHaveBeenCalled();
    expect(tx.jobReport.create).not.toHaveBeenCalled();
  });

  it('rejects queued progress after reassignment before attempting a transition', async () => {
    bookingQuery.getWorkflowContext.mockResolvedValue({
      technicianId: 'another',
      status: 'ASSIGNED',
    });
    await expect(
      service.transition(
        technicianId,
        bookingId,
        { to: 'EN_ROUTE' },
        { expectedScheduledStart: new Date().toISOString() },
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(transitions.transition).not.toHaveBeenCalled();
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

  it('rejects offline acceptance before reading the booking', async () => {
    tx.technicianProfile.findUnique.mockResolvedValue({ isOnline: false });
    await expect(
      service.transition(technicianId, bookingId, { to: 'ASSIGNED' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(bookingQuery.getWorkflowContext).not.toHaveBeenCalled();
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

  it('leaves repair approval verification to the booking transition service', async () => {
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
      { serviceDomain: 'REPAIR' },
      tx,
    );
  });

  it('creates one report and transitions to WORK_DONE in the same transaction', async () => {
    bookingQuery.getWorkflowContext.mockResolvedValue({
      bookingId,
      technicianId,
      status: 'IN_PROGRESS',
      version: 0,
      serviceDomain: 'CLEANING',
    });
    transitions.transition.mockResolvedValue({ id: bookingId, status: 'WORK_DONE', version: 4 });

    await expect(
      service.submitReport(technicianId, bookingId, {
        ...photoKeys,
        checkedItems: ['scope', 'result', 'cleanup'],
        note: 'Ghi chú',
      }),
    ).resolves.toMatchObject({ bookingId, status: 'WORK_DONE', version: 4, ...photoKeys });
    expect(tx.jobReport.create).toHaveBeenCalledWith({
      data: { bookingId, technicianId, ...photoKeys, note: 'Ghi chú' },
    });
    expect(transitions.transition).toHaveBeenCalledWith(
      bookingId,
      'WORK_DONE',
      { kind: 'TECHNICIAN', id: technicianId },
      {
        checkedItems: ['scope', 'result', 'cleanup'],
        photosComplete: true,
        serviceDomain: 'CLEANING',
      },
      tx,
    );
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])(
    'passes inspection guard flag %s inside the work-done transaction',
    async (reported) => {
      bookingQuery.getWorkflowContext.mockResolvedValue({
        bookingId,
        technicianId,
        status: 'IN_PROGRESS',
        version: 0,
        serviceDomain: 'INSPECTION',
      });
      transitions.transition.mockResolvedValue({ id: bookingId, status: 'WORK_DONE', version: 1 });
      inspections.hasReport.mockResolvedValue(reported);
      const checkedItems = ['scope', 'result', 'cleanup'];
      await service.submitReport(technicianId, bookingId, { ...photoKeys, checkedItems });
      expect(inspections.hasReport).toHaveBeenCalledWith(bookingId, tx);
      expect(transitions.transition).toHaveBeenCalledWith(
        bookingId,
        'WORK_DONE',
        { kind: 'TECHNICIAN', id: technicianId },
        {
          checkedItems,
          photosComplete: true,
          serviceDomain: 'INSPECTION',
          inspectionReported: reported,
        },
        tx,
      );
    },
  );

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
      version: 0,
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
