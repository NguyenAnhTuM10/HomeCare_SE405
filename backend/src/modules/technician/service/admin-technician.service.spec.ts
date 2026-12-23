import { TechnicianCodeConflictError } from '../../identity';
import { AdminTechnicianService } from './admin-technician.service';

describe('AdminTechnicianService (HC-42)', () => {
  const tx = {
    technicianProfile: { create: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
  };
  const prisma = {
    $transaction: jest.fn((fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    technicianProfile: { findMany: jest.fn() },
  };
  const accounts = {
    hashPassword: jest.fn().mockResolvedValue('hashed'),
    createAccount: jest.fn(),
    listTechnicianAccounts: jest.fn(),
  };
  const audit = { record: jest.fn() };
  const outbox = { enqueue: jest.fn() };
  const service = new AdminTechnicianService(
    prisma as never,
    accounts as never,
    audit as never,
    outbox as never,
  );
  const actor = { id: 'admin-1', role: 'ADMIN' } as never;
  const meta = { ip: '127.0.0.1' } as never;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('creates the account, profile, audit and outbox in one transaction', async () => {
    accounts.createAccount.mockResolvedValue({
      id: 'tech-1',
      fullName: 'Thợ A',
      email: null,
      phone: '0900000111',
      technicianCode: 'TECH-089',
      status: 'ACTIVE',
      lastLoginAt: null,
      createdAt: new Date('2026-12-22T00:00:00Z'),
    });
    tx.technicianProfile.create.mockResolvedValue({
      skills: ['CLEANING'],
      serviceAreas: ['Quận 7'],
      experienceYears: 2,
      rating: 5,
      completedJobs: 0,
      isOnline: false,
      dispatchSuspended: false,
    });

    const view = await service.create(
      actor,
      {
        fullName: 'Thợ A',
        phone: '0900000111',
        password: 'Secret123',
        skills: ['CLEANING'],
        serviceAreas: ['Quận 7'],
        experienceYears: 2,
      },
      meta,
    );

    expect(view).toMatchObject({
      technicianCode: 'TECH-089',
      dispatchSuspended: false,
      status: 'ACTIVE',
      serviceAreas: ['Quận 7'],
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'admin.technician_created', entityId: 'tech-1' }),
      tx,
    );
    expect(outbox.enqueue).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ type: 'technician.created' }),
    );
    expect(tx.technicianProfile.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ userId: 'tech-1', skills: ['CLEANING'] }),
      }),
    );
  });

  it('answers 409 instead of an internal error when every generated code is taken', async () => {
    accounts.createAccount.mockRejectedValue(new TechnicianCodeConflictError());
    await expect(
      service.create(
        actor,
        {
          fullName: 'Thợ A',
          password: 'Secret123',
          skills: ['CLEANING'],
          serviceAreas: ['Quận 7'],
          experienceYears: 0,
        },
        meta,
      ),
    ).rejects.toMatchObject({ status: 409, code: 'TECHNICIAN_IDENTIFIER_TAKEN' });
    expect(accounts.createAccount).toHaveBeenCalledTimes(5);
  });

  it('filters the list by dispatch suspension through the technician profile', async () => {
    prisma.technicianProfile.findMany.mockResolvedValue([{ userId: 'tech-1' }]);
    accounts.listTechnicianAccounts.mockResolvedValue({
      items: [
        {
          id: 'tech-1',
          fullName: 'Thợ A',
          email: null,
          phone: null,
          technicianCode: 'TECH-089',
          status: 'ACTIVE',
          loginLocked: false,
          lastLoginAt: null,
          createdAt: new Date('2026-12-22T00:00:00Z'),
        },
      ],
      total: 1,
    });
    prisma.technicianProfile.findMany
      .mockResolvedValueOnce([{ userId: 'tech-1' }])
      .mockResolvedValueOnce([
        {
          userId: 'tech-1',
          skills: ['CLEANING'],
          serviceAreas: ['Quận 7'],
          experienceYears: 2,
          rating: 5,
          completedJobs: 0,
          isOnline: false,
          dispatchSuspended: true,
        },
      ]);

    const page = await service.list({
      dispatchSuspended: true,
      page: 1,
      pageSize: 10,
    });
    expect(accounts.listTechnicianAccounts).toHaveBeenCalledWith(
      expect.objectContaining({ ids: ['tech-1'] }),
    );
    expect(page.items[0]?.dispatchSuspended).toBe(true);
  });

  it('returns an empty page when no technician matches the suspension filter', async () => {
    prisma.technicianProfile.findMany.mockResolvedValue([]);
    const page = await service.list({ dispatchSuspended: false, page: 1, pageSize: 10 });
    expect(page).toEqual({ items: [], page: 1, pageSize: 10, total: 0 });
    expect(accounts.listTechnicianAccounts).not.toHaveBeenCalled();
  });
});
