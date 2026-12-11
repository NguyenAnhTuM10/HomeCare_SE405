import type { AppConfig } from '../../common/config/app-config';
import type { AuditService } from '../../common/audit/audit.service';
import type { MailService } from '../../common/mail/mail.service';
import type { OutboxService } from '../../common/outbox/outbox.service';
import type { PrismaService } from '../../common/prisma/prisma.service';
import type { AuthenticatedUser } from './identity.types';
import { PasswordResetService, generateResetToken, hashResetToken } from './password-reset.service';
import type { PasswordService } from './password.service';
import type { TokenService } from './token.service';

const USER = {
  id: '0190a000-0000-7000-8000-000000000001',
  email: 'an@example.com',
  fullName: 'Nguyễn Văn An',
  status: 'ACTIVE',
  passwordHash: 'argon2-old',
  role: 'CUSTOMER',
} as const;

const meta = { ip: '127.0.0.1', userAgent: 'jest' };

function setup() {
  const prisma = {
    user: { findUnique: jest.fn(), update: jest.fn() },
    passwordResetToken: { findUnique: jest.fn(), create: jest.fn(), updateMany: jest.fn() },
    $transaction: jest.fn(),
  };
  // Every service call opens one transaction; hand it the same fake client.
  prisma.$transaction.mockImplementation(async (fn: (tx: typeof prisma) => unknown) => fn(prisma));

  const passwords = { hash: jest.fn(async (p: string) => `argon2:${p}`), verify: jest.fn() };
  const tokens = {
    revokeAllSessions: jest.fn(async () => 3),
    revokeAllSessionsInTx: jest.fn(async (..._args: unknown[]) => ['session-2', 'session-3']),
    revokeOtherSessionsInTx: jest.fn(async (..._args: unknown[]) => ['session-2']),
    publishSessionRevocations: jest.fn(async (..._args: unknown[]) => undefined),
  };
  const audit = { record: jest.fn(async (_entry: unknown, _tx?: unknown) => undefined) };
  const outbox = { enqueue: jest.fn(async (_tx: unknown, _event: unknown) => undefined) };
  const mail = {
    sendResetLink: jest.fn(
      async (_mail: { to: string; resetUrl: string; fullName: string; expiresInMinutes: number }) =>
        true,
    ),
    sendPasswordChanged: jest.fn(async (_mail: { to: string; fullName: string }) => true),
  };
  const config = {
    get: jest.fn((key: string) => {
      const values: Record<string, unknown> = {
        PASSWORD_RESET_TTL_MINUTES: 30,
        PASSWORD_RESET_URL: 'http://app.homecare.test/reset-password',
      };
      return values[key];
    }),
  };

  const service = new PasswordResetService(
    prisma as unknown as PrismaService,
    passwords as unknown as PasswordService,
    tokens as unknown as TokenService,
    audit as unknown as AuditService,
    outbox as unknown as OutboxService,
    mail as unknown as MailService,
    config as unknown as AppConfig,
  );

  return { service, prisma, passwords, tokens, audit, outbox, mail, config };
}

describe('PasswordResetService', () => {
  describe('requestReset', () => {
    it('stores only the hash of the emailed token, in the same transaction as audit + outbox', async () => {
      const { service, prisma, mail, audit, outbox } = setup();
      prisma.user.findUnique.mockResolvedValue(USER);
      prisma.passwordResetToken.updateMany.mockResolvedValue({ count: 1 });
      prisma.passwordResetToken.create.mockResolvedValue({});

      await service.requestReset({ email: USER.email }, meta);

      expect(mail.sendResetLink).toHaveBeenCalledTimes(1);
      const sent = mail.sendResetLink.mock.calls[0][0] as { to: string; resetUrl: string };
      expect(sent.to).toBe(USER.email);

      const rawToken = new URL(sent.resetUrl).searchParams.get('token')!;
      const stored = prisma.passwordResetToken.create.mock.calls[0][0] as {
        data: { userId: string; tokenHash: string; expiresAt: Date };
      };
      expect(stored.data.tokenHash).toBe(hashResetToken(rawToken));
      expect(stored.data.tokenHash).not.toContain(rawToken);
      expect(stored.data.userId).toBe(USER.id);
      // 30 minutes from now
      expect(stored.data.expiresAt.getTime()).toBeGreaterThan(Date.now() + 29 * 60_000);

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(audit.record.mock.calls[0][1]).toBe(prisma);
      expect(outbox.enqueue.mock.calls[0][0]).toBe(prisma);
      expect(outbox.enqueue.mock.calls[0][1]).toMatchObject({
        type: 'identity.password_reset_requested',
        aggregateId: USER.id,
      });
    });

    it('silently does nothing for an unknown email, so accounts cannot be enumerated', async () => {
      const { service, prisma, mail, outbox } = setup();
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(
        service.requestReset({ email: 'nobody@example.com' }, meta),
      ).resolves.toBeUndefined();

      expect(prisma.passwordResetToken.create).not.toHaveBeenCalled();
      expect(mail.sendResetLink).not.toHaveBeenCalled();
      expect(outbox.enqueue).not.toHaveBeenCalled();
    });

    it('silently skips a locked account', async () => {
      const { service, prisma, mail } = setup();
      prisma.user.findUnique.mockResolvedValue({ ...USER, status: 'LOCKED' });

      await service.requestReset({ email: USER.email }, meta);

      expect(mail.sendResetLink).not.toHaveBeenCalled();
    });

    it('keeps the request successful when the mail server fails', async () => {
      const { service, prisma, mail } = setup();
      prisma.user.findUnique.mockResolvedValue(USER);
      prisma.passwordResetToken.updateMany.mockResolvedValue({ count: 0 });
      prisma.passwordResetToken.create.mockResolvedValue({});
      mail.sendResetLink.mockRejectedValue(new Error('SMTP down'));

      await expect(service.requestReset({ email: USER.email }, meta)).resolves.toBeUndefined();
    });
  });

  describe('resetPassword', () => {
    const tokenRecord = {
      id: '0190a000-0000-7000-8000-000000000009',
      userId: USER.id,
      expiresAt: new Date(Date.now() + 10 * 60_000),
      usedAt: null,
    };

    it('rejects an unknown token', async () => {
      const { service, prisma } = setup();
      prisma.passwordResetToken.findUnique.mockResolvedValue(null);

      await expect(
        service.resetPassword({ token: generateResetToken(), newPassword: 'NewPass123' }, meta),
      ).rejects.toMatchObject({ code: 'AUTH_RESET_TOKEN_INVALID' });
    });

    it('rejects an expired token', async () => {
      const { service, prisma } = setup();
      prisma.passwordResetToken.findUnique.mockResolvedValue({
        ...tokenRecord,
        expiresAt: new Date(Date.now() - 1000),
      });

      await expect(
        service.resetPassword({ token: generateResetToken(), newPassword: 'NewPass123' }, meta),
      ).rejects.toMatchObject({ code: 'AUTH_RESET_TOKEN_INVALID' });
    });

    it('rejects a token that was already used', async () => {
      const { service, prisma, passwords } = setup();
      prisma.passwordResetToken.findUnique.mockResolvedValue({
        ...tokenRecord,
        usedAt: new Date(),
      });

      await expect(
        service.resetPassword({ token: generateResetToken(), newPassword: 'NewPass123' }, meta),
      ).rejects.toMatchObject({ code: 'AUTH_RESET_TOKEN_INVALID' });
      expect(passwords.hash).not.toHaveBeenCalled();
    });

    it('rejects the loser of two concurrent uses of the same link', async () => {
      const { service, prisma } = setup();
      prisma.passwordResetToken.findUnique.mockResolvedValue(tokenRecord);
      prisma.passwordResetToken.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.resetPassword({ token: generateResetToken(), newPassword: 'NewPass123' }, meta),
      ).rejects.toMatchObject({ code: 'AUTH_RESET_TOKEN_INVALID' });
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('rolls the password change back when revocation fails, so no spent link is left behind', async () => {
      const { service, prisma, tokens } = setup();
      prisma.passwordResetToken.findUnique.mockResolvedValue(tokenRecord);

      // Fake transaction that only keeps writes when the body commits.
      const state: { passwordHash: string; tokenUsed: boolean } = {
        passwordHash: USER.passwordHash,
        tokenUsed: false,
      };
      const tx = {
        user: {
          update: jest.fn(async (args: { data: { passwordHash: string } }) => {
            state.passwordHash = args.data.passwordHash;
            return {};
          }),
        },
        passwordResetToken: {
          updateMany: jest.fn(async () => {
            state.tokenUsed = true;
            return { count: 1 };
          }),
        },
        session: {
          findMany: jest.fn(async () => [{ id: 'session-2' }]),
          updateMany: jest.fn(async () => ({ count: 1 })),
        },
      };
      prisma.$transaction.mockImplementation(async (fn: (client: unknown) => unknown) => {
        const snapshot = { ...state };
        try {
          return await fn(tx);
        } catch (err) {
          Object.assign(state, snapshot);
          throw err;
        }
      });
      tokens.revokeAllSessionsInTx.mockRejectedValue(new Error('db down while revoking'));

      await expect(
        service.resetPassword({ token: generateResetToken(), newPassword: 'NewPass123' }, meta),
      ).rejects.toThrow('db down while revoking');

      // Nothing committed: old password still valid, link still usable, no stale Redis markers.
      expect(state.passwordHash).toBe('argon2-old');
      expect(state.tokenUsed).toBe(false);
      expect(tokens.publishSessionRevocations).not.toHaveBeenCalled();
    });

    it('changes the password, burns every pending link and revokes every session', async () => {
      const { service, prisma, tokens, audit, outbox } = setup();
      prisma.passwordResetToken.findUnique.mockResolvedValue(tokenRecord);
      prisma.passwordResetToken.updateMany.mockResolvedValue({ count: 1 });
      prisma.user.update.mockResolvedValue({});

      await service.resetPassword({ token: generateResetToken(), newPassword: 'NewPass123' }, meta);

      const update = prisma.user.update.mock.calls[0][0] as {
        where: { id: string };
        data: { passwordHash: string };
      };
      expect(update.where.id).toBe(USER.id);
      expect(update.data.passwordHash).toBe('argon2:NewPass123');

      // The token itself, then every other pending link of the account
      expect(prisma.passwordResetToken.updateMany).toHaveBeenCalledTimes(2);
      // Revocation is handed the transaction client, so it commits with the password (HC-22).
      expect(tokens.revokeAllSessionsInTx).toHaveBeenCalledWith(prisma, USER.id, 'password_reset');
      expect(tokens.publishSessionRevocations).toHaveBeenCalledWith(
        ['session-2', 'session-3'],
        'password_reset',
      );
      expect(audit.record.mock.calls[0][0]).toMatchObject({
        action: 'auth.password_reset_completed',
      });
      expect(outbox.enqueue.mock.calls[0][1]).toMatchObject({
        type: 'identity.password_reset_completed',
      });
    });
  });

  describe('changePassword', () => {
    const user: AuthenticatedUser = { id: USER.id, role: 'CUSTOMER', sessionId: 'session-1' };

    it('refuses the wrong current password and audits the failure', async () => {
      const { service, prisma, passwords, audit, outbox } = setup();
      prisma.user.findUnique.mockResolvedValue(USER);
      passwords.verify.mockResolvedValue(false);

      await expect(
        service.changePassword(
          user,
          { currentPassword: 'WrongPass1', newPassword: 'NewPass123' },
          meta,
        ),
      ).rejects.toMatchObject({ code: 'AUTH_CURRENT_PASSWORD_INVALID' });

      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(outbox.enqueue).not.toHaveBeenCalled();
      expect(audit.record.mock.calls[0][0]).toMatchObject({
        action: 'auth.password_change_failed',
      });
    });

    it('fails the change when revoking the other sessions fails, inside the same transaction', async () => {
      const { service, prisma, passwords, tokens } = setup();
      prisma.user.findUnique.mockResolvedValue(USER);
      passwords.verify.mockResolvedValue(true);
      prisma.user.update.mockResolvedValue({});
      prisma.passwordResetToken.updateMany.mockResolvedValue({ count: 1 });
      tokens.revokeOtherSessionsInTx.mockRejectedValue(new Error('db down while revoking'));

      await expect(
        service.changePassword(
          user,
          { currentPassword: 'Secret123', newPassword: 'NewPass123' },
          meta,
        ),
      ).rejects.toThrow('db down while revoking');

      expect(tokens.revokeOtherSessionsInTx).toHaveBeenCalledWith(
        prisma,
        USER.id,
        'session-1',
        'password_changed',
      );
      expect(tokens.publishSessionRevocations).not.toHaveBeenCalled();
    });

    it('keeps this device signed in and revokes the others', async () => {
      const { service, prisma, passwords, tokens, audit, outbox, mail } = setup();
      prisma.user.findUnique.mockResolvedValue(USER);
      passwords.verify.mockResolvedValue(true);
      prisma.$transaction.mockImplementation(async (fn: (tx: typeof prisma) => unknown) =>
        fn(prisma),
      );
      prisma.user.update.mockResolvedValue({});
      prisma.passwordResetToken.updateMany.mockResolvedValue({ count: 1 });

      await service.changePassword(
        user,
        { currentPassword: 'Secret123', newPassword: 'NewPass123' },
        meta,
      );

      expect(passwords.verify).toHaveBeenCalledWith(USER.passwordHash, 'Secret123');
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: USER.id },
        data: { passwordHash: 'argon2:NewPass123' },
      });
      expect(tokens.revokeOtherSessionsInTx).toHaveBeenCalledWith(
        prisma,
        USER.id,
        'session-1',
        'password_changed',
      );
      expect(tokens.publishSessionRevocations).toHaveBeenCalledWith(
        ['session-2'],
        'password_changed',
      );
      expect(audit.record.mock.calls[0][0]).toMatchObject({ action: 'auth.password_changed' });
      expect(outbox.enqueue.mock.calls[0][1]).toMatchObject({ type: 'identity.password_changed' });
      // The owner hears about the change, so a hijacked session cannot rotate it silently.
      expect(mail.sendPasswordChanged).toHaveBeenCalledWith({
        to: USER.email,
        fullName: USER.fullName,
      });
    });

    it('still succeeds when the notification email cannot be sent', async () => {
      const { service, prisma, passwords, mail } = setup();
      prisma.user.findUnique.mockResolvedValue(USER);
      passwords.verify.mockResolvedValue(true);
      prisma.user.update.mockResolvedValue({});
      prisma.passwordResetToken.updateMany.mockResolvedValue({ count: 1 });
      mail.sendPasswordChanged.mockRejectedValue(new Error('smtp down'));

      await expect(
        service.changePassword(
          user,
          { currentPassword: 'Secret123', newPassword: 'NewPass123' },
          meta,
        ),
      ).resolves.toBeUndefined();

      expect(prisma.user.update).toHaveBeenCalled();
      expect(mail.sendPasswordChanged).toHaveBeenCalledTimes(1);
    });
  });
});
