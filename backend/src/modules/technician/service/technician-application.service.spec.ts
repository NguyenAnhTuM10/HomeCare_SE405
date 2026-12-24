/** Kiểm luồng nộp và quyết định đơn KTV tại biên service (spec §2). */
import { AppException } from '../../../common/http/app.exception';
import { TechnicianCodeConflictError } from '../../identity';
import { AdminTechnicianService } from './admin-technician.service';
import { TechnicianApplicationService } from './technician-application.service';

describe('TechnicianApplicationService', () => {
  const input = {
    fullName: 'Thợ Kiểm Thử',
    email: 'tho@example.com',
    phone: '0912345678',
    skills: ['REPAIR' as const],
    serviceAreas: ['Quận 7'],
    experienceYears: 2,
  };
  const actor = { id: 'admin-1', role: 'ADMIN' } as never;
  const meta = { ip: null, userAgent: null };
  const row = {
    ...input,
    id: 'app-1',
    status: 'APPROVED',
    createdAt: new Date(),
    decidedAt: new Date(),
    certificates: null,
    introduction: null,
    rejectReason: null,
    technicianCode: 'TECH-001',
  };

  function setup() {
    const clients: object[] = [];
    const profile = {
      ...input,
      rating: 0,
      completedJobs: 0,
      isOnline: false,
      dispatchSuspended: false,
    };
    const prisma = {
      $transaction: jest.fn(async (work: (tx: object) => Promise<unknown>) => {
        const tx = { technicianProfile: { create: jest.fn().mockResolvedValue(profile) } };
        clients.push(tx);
        return work(tx);
      }),
    };
    const applications = {
      submit: jest.fn(),
      decide: jest.fn().mockResolvedValue({ count: 1 }),
      find: jest.fn().mockResolvedValue(row),
      assignTechnician: jest.fn().mockResolvedValue(row),
    };
    const accounts = {
      identifierExists: jest.fn().mockResolvedValue(false),
      hashPassword: jest.fn().mockResolvedValue('hashed'),
      createAccount: jest.fn().mockResolvedValue({ ...row, id: 'tech-1', lastLoginAt: null }),
    };
    const audit = { record: jest.fn() };
    const outbox = { enqueue: jest.fn() };
    const technicians = new AdminTechnicianService(
      prisma as never,
      accounts as never,
      audit as never,
      outbox as never,
    );
    const service = new TechnicianApplicationService(
      prisma as never,
      applications as never,
      accounts as never,
      technicians,
      audit as never,
      outbox as never,
    );
    return { service, accounts, prisma, applications, clients, audit, outbox };
  }

  it('returns the same acknowledgement for both identifier outcomes', async () => {
    const { service, accounts, applications } = setup();
    await expect(service.submit(input)).resolves.toEqual({ received: true });
    accounts.identifierExists.mockResolvedValue(true);
    await expect(service.submit(input)).resolves.toEqual({ received: true });
    expect(applications.submit).toHaveBeenCalledTimes(1);
    expect(accounts.identifierExists).toHaveBeenCalledWith({
      email: input.email,
      phone: input.phone,
    });
  });

  it('hashes before the first transaction and retries the entire claim on a TECH collision', async () => {
    const { service, accounts, prisma, clients, applications, outbox, audit } = setup();
    accounts.createAccount.mockRejectedValueOnce(new TechnicianCodeConflictError());
    await expect(service.approve(actor, row.id, meta)).resolves.toMatchObject({
      technicianCode: 'TECH-001',
    });
    expect(accounts.hashPassword).toHaveBeenCalledTimes(1);
    expect(accounts.hashPassword.mock.calls[0][0]).toMatch(/^[\w-]{43}$/);
    expect(accounts.hashPassword.mock.invocationCallOrder[0]).toBeLessThan(
      prisma.$transaction.mock.invocationCallOrder[0],
    );
    expect(clients).toHaveLength(2);
    expect(clients[0]).not.toBe(clients[1]);
    clients.forEach((tx) =>
      expect(applications.decide).toHaveBeenCalledWith(
        row.id,
        expect.objectContaining({ status: 'APPROVED' }),
        tx,
      ),
    );
    expect(applications.assignTechnician).toHaveBeenCalledWith(
      row.id,
      'tech-1',
      'TECH-001',
      clients[1],
    );
    expect(outbox.enqueue).toHaveBeenCalledWith(
      clients[1],
      expect.objectContaining({
        type: 'technician.application_decided',
        payload: { applicationId: row.id },
      }),
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'admin.technician_application_approved' }),
      clients[1],
    );
  });

  it('does not retry an identifier conflict or record an approval event', async () => {
    const { service, accounts, prisma, applications, audit, outbox } = setup();
    accounts.createAccount.mockRejectedValueOnce(
      AppException.conflict('TECHNICIAN_IDENTIFIER_TAKEN', 'Định danh đã được dùng'),
    );
    await expect(service.approve(actor, row.id, meta)).rejects.toMatchObject({
      code: 'TECHNICIAN_IDENTIFIER_TAKEN',
      status: 409,
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(applications.assignTechnician).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });

  it.each([
    [row, 409],
    [null, 404],
  ])('distinguishes decided and missing applications (%j)', async (application, status) => {
    const { service, applications, accounts, outbox } = setup();
    applications.decide.mockResolvedValue({ count: 0 });
    applications.find.mockResolvedValue(application);
    await expect(service.reject(actor, row.id, 'Chưa đủ kinh nghiệm', meta)).rejects.toMatchObject({
      status,
    });
    expect(accounts.createAccount).not.toHaveBeenCalled();
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });
});
