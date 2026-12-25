import { Prisma } from '../../generated/prisma/client';
import {
  TechnicianAccountAdminService,
  TechnicianCodeConflictError,
} from './technician-account-admin.service';

describe('TechnicianAccountAdminService (HC-42)', () => {
  const tx = {
    user: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
    },
  };
  const passwords = { hash: jest.fn().mockResolvedValue('hashed') };
  const throttle = { isLockedForUser: jest.fn().mockResolvedValue(false) };
  const service = new TechnicianAccountAdminService(
    { $transaction: jest.fn() } as never,
    passwords as never,
    throttle as never,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    tx.user.findFirst.mockResolvedValue(null);
    tx.user.findMany.mockResolvedValue([{ technicianCode: 'TECH-088' }]);
    tx.user.create.mockImplementation(({ data }: { data: Record<string, unknown> }) =>
      Promise.resolve({
        id: 'tech-1',
        ...data,
        status: 'ACTIVE',
        lastLoginAt: null,
        createdAt: new Date('2026-12-22T00:00:00Z'),
      }),
    );
  });

  it('rejects an email already used by any account (ACC-6)', async () => {
    tx.user.findFirst.mockResolvedValue({ id: 'customer-1' });
    await expect(
      service.createAccount(tx as never, {
        fullName: 'Thợ A',
        email: 'khach@example.com',
        phone: null,
        passwordHash: 'hashed',
      }),
    ).rejects.toMatchObject({ code: 'TECHNICIAN_IDENTIFIER_TAKEN', status: 409 });
    expect(tx.user.create).not.toHaveBeenCalled();
  });

  it('creates the account with the next TECH code', async () => {
    const created = await service.createAccount(tx as never, {
      fullName: 'Thợ A',
      email: null,
      phone: '0900000111',
      passwordHash: 'hashed',
    });
    expect(created.technicianCode).toBe('TECH-089');
    expect(tx.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ role: 'TECHNICIAN', technicianCode: 'TECH-089' }),
      }),
    );
  });

  /** Kiểm tên khóa duy nhất từ adapter PostgreSQL khi hai yêu cầu cùng lấy một mã. */
  it.each([
    ['technician_code', 'TechnicianCodeConflictError'],
    ['email', 'TECHNICIAN_IDENTIFIER_TAKEN'],
    ['phone', 'TECHNICIAN_IDENTIFIER_TAKEN'],
  ])('classifies a PostgreSQL unique conflict on %s', async (field, expected) => {
    tx.user.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '7',
        meta: { driverAdapterError: { cause: { constraint: { fields: [field] } } } },
      }),
    );
    const error =
      expected === 'TechnicianCodeConflictError'
        ? TechnicianCodeConflictError
        : { status: 409, code: expected };
    const result = expect(
      service.createAccount(tx as never, {
        fullName: 'Thợ A',
        email: 'tho@example.com',
        phone: '0900000111',
        passwordHash: 'hashed',
      }),
    );
    if (typeof error === 'function') await result.rejects.toBeInstanceOf(error);
    else await result.rejects.toMatchObject(error);
  });
});
