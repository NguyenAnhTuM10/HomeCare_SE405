import type { AuditLog } from '../../../generated/prisma/client';
import { toAdminAuditLog } from './audit-log.mapper';

describe('admin audit log mapper', () => {
  it('keeps actor, action and metadata JSON for lock reasons', () => {
    const row = {
      id: 'a1',
      actorId: 'u1',
      actorRole: 'ADMIN',
      action: 'admin.user_locked',
      entityType: 'user',
      entityId: 'u2',
      ip: '127.0.0.1',
      metadata: { reason: 'Gian lận', loginLockCleared: false },
      createdAt: new Date('2026-12-22T03:00:00.000Z'),
    } as AuditLog;
    expect(toAdminAuditLog(row, 'Admin A')).toEqual({
      id: 'a1',
      actorId: 'u1',
      actorRole: 'ADMIN',
      actorName: 'Admin A',
      action: 'admin.user_locked',
      entityType: 'user',
      entityId: 'u2',
      ip: '127.0.0.1',
      metadata: { reason: 'Gian lận', loginLockCleared: false },
      createdAt: '2026-12-22T03:00:00.000Z',
    });
  });

  it('returns null metadata and actor name when absent', () => {
    const row = {
      id: 'a2',
      actorId: null,
      actorRole: null,
      action: 'payment.succeeded',
      entityType: 'payment',
      entityId: null,
      ip: null,
      metadata: null,
      createdAt: new Date('2026-12-22T03:00:00.000Z'),
    } as AuditLog;
    expect(toAdminAuditLog(row, null)).toMatchObject({
      actorId: null,
      actorName: null,
      metadata: null,
    });
  });
});
