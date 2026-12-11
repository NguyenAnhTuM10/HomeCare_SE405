import { createHash, randomBytes } from 'node:crypto';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import type {
  ChangePasswordInput,
  ForgotPasswordInput,
  ResetPasswordInput,
} from '@homecare/shared';
import { AuditService } from '../../common/audit/audit.service';
import { AppConfig } from '../../common/config/app-config';
import { AppException } from '../../common/http/app.exception';
import type { RequestMeta } from '../../common/http/request-meta';
import { authEvents } from '../../common/metrics/metrics';
import { OutboxService } from '../../common/outbox/outbox.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { MailService } from '../../infra/mail';
import { passwordChangedMail, resetLinkMail } from './identity-mail';
import type { AuthenticatedUser } from './identity.types';
import { PasswordService } from './password.service';
import { TokenService } from './token.service';

const RESET_TOKEN_BYTES = 32;

export function generateResetToken(): string {
  return randomBytes(RESET_TOKEN_BYTES).toString('base64url');
}

/** Only the hash is stored, like refresh tokens: a database leak does not hand out reset links. */
export function hashResetToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

/**
 * HC-22 — forgot/reset/change password.
 * - Reset link: one-time token, stored hashed, expires after PASSWORD_RESET_TTL_MINUTES.
 * - "Forgot" always answers the same way, so it cannot be used to enumerate accounts.
 * - A completed reset revokes every session (an attacker holding a stolen session is kicked out).
 *   The revocation commits in the same transaction as the new password and the burned link, so a
 *   crash between steps cannot leave an old session alive on a spent link (HC-22).
 * - Changing the password keeps the current device signed in and revokes the others, with the
 *   same atomicity, then emails the account owner so a hijacked session cannot change it silently.
 */
@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly mail: MailService,
    private readonly config: AppConfig,
  ) {}

  /** Always resolves, whether the address exists, is locked or has no email. */
  async requestReset(input: ForgotPasswordInput, meta: RequestMeta): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { email: input.email },
      select: { id: true, email: true, fullName: true, status: true },
    });
    if (!user?.email || user.status !== 'ACTIVE') {
      authEvents.inc({ event: 'password_reset_request_unknown' });
      return;
    }

    const rawToken = generateResetToken();
    const ttlMinutes = this.config.get('PASSWORD_RESET_TTL_MINUTES');
    const expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000);

    await this.prisma.$transaction(async (tx) => {
      // A newer link replaces the old ones: only the last email works, so a leaked older link dies.
      await tx.passwordResetToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      await tx.passwordResetToken.create({
        data: { userId: user.id, tokenHash: hashResetToken(rawToken), expiresAt },
      });
      await this.audit.record(
        {
          action: 'auth.password_reset_requested',
          entityType: 'user',
          entityId: user.id,
          ip: meta.ip,
          metadata: { expiresAt: expiresAt.toISOString() },
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: 'identity.password_reset_requested',
        aggregateType: 'user',
        aggregateId: user.id,
        payload: { userId: user.id, expiresAt: expiresAt.toISOString() },
      });
    });

    authEvents.inc({ event: 'password_reset_requested' });
    try {
      const resetUrl = `${this.config.get('PASSWORD_RESET_URL')}?token=${encodeURIComponent(rawToken)}`;
      await this.mail.send({
        to: user.email,
        ...resetLinkMail({ fullName: user.fullName, resetUrl, expiresInMinutes: ttlMinutes }),
      });
    } catch (err) {
      // The token is already valid; a mail hiccup must not reveal whether the account exists.
      this.logger.error({ err, userId: user.id }, 'Failed to send password reset email');
    }
  }

  async resetPassword(input: ResetPasswordInput, meta: RequestMeta): Promise<void> {
    const now = new Date();
    const record = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash: hashResetToken(input.token) },
      select: { id: true, userId: true, expiresAt: true, usedAt: true },
    });
    if (!record || record.usedAt || record.expiresAt <= now) throw this.invalidToken();

    // Hash outside the transaction: Argon2 takes ~100ms and must not hold a connection.
    const passwordHash = await this.passwords.hash(input.newPassword);

    const revokedSessionIds = await this.prisma.$transaction(async (tx) => {
      // Conditional update = atomic claim: two concurrent uses of the same link, one wins.
      const won = await tx.passwordResetToken.updateMany({
        where: { id: record.id, usedAt: null },
        data: { usedAt: now },
      });
      if (won.count !== 1) return null;

      await tx.user.update({ where: { id: record.userId }, data: { passwordHash } });
      // Every other pending link of this account dies with the old password.
      await tx.passwordResetToken.updateMany({
        where: { userId: record.userId, usedAt: null },
        data: { usedAt: now },
      });
      await this.audit.record(
        {
          action: 'auth.password_reset_completed',
          entityType: 'user',
          entityId: record.userId,
          actorId: record.userId,
          ip: meta.ip,
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: 'identity.password_reset_completed',
        aggregateType: 'user',
        aggregateId: record.userId,
        payload: { userId: record.userId },
      });
      // HC-22: revocation belongs to this transaction, so the new password, the burned link and
      // the death of every old session commit together — a crash cannot leave a live session on
      // a link that is already spent.
      return this.tokens.revokeAllSessionsInTx(tx, record.userId, 'password_reset');
    });

    if (revokedSessionIds === null) throw this.invalidToken();

    await this.tokens.publishSessionRevocations(revokedSessionIds, 'password_reset');
    authEvents.inc({ event: 'password_reset_completed' });
    this.logger.log(
      { userId: record.userId, sessions: revokedSessionIds.length },
      'Password reset completed',
    );
  }

  async changePassword(
    user: AuthenticatedUser,
    input: ChangePasswordInput,
    meta: RequestMeta,
  ): Promise<void> {
    const row = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { id: true, email: true, fullName: true, passwordHash: true, role: true },
    });
    if (!row) throw AppException.unauthenticated();

    if (!(await this.passwords.verify(row.passwordHash, input.currentPassword))) {
      authEvents.inc({ event: 'password_change_failed' });
      await this.audit.record({
        action: 'auth.password_change_failed',
        entityType: 'user',
        entityId: user.id,
        actorId: user.id,
        actorRole: row.role,
        ip: meta.ip,
      });
      throw new AppException(
        'AUTH_CURRENT_PASSWORD_INVALID',
        'Mật khẩu hiện tại không đúng',
        HttpStatus.BAD_REQUEST,
      );
    }

    const passwordHash = await this.passwords.hash(input.newPassword);
    const now = new Date();

    const revokedSessionIds = await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
      await tx.passwordResetToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: now },
      });
      await this.audit.record(
        {
          action: 'auth.password_changed',
          entityType: 'user',
          entityId: user.id,
          actorId: user.id,
          actorRole: row.role,
          ip: meta.ip,
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: 'identity.password_changed',
        aggregateType: 'user',
        aggregateId: user.id,
        payload: { userId: user.id },
      });
      // HC-22: the same atomicity rule as reset — this device stays signed in, the others die
      // in the same transaction as the password change.
      return this.tokens.revokeOtherSessionsInTx(tx, user.id, user.sessionId, 'password_changed');
    });

    await this.tokens.publishSessionRevocations(revokedSessionIds, 'password_changed');
    authEvents.inc({ event: 'password_changed' });
    this.logger.log({ userId: user.id, sessions: revokedSessionIds.length }, 'Password changed');

    // After the commit and best effort: the password is already changed, so a mail failure must
    // not turn a successful change into an error response.
    if (row.email) {
      try {
        await this.mail.send({
          to: row.email,
          ...passwordChangedMail({ email: row.email, fullName: row.fullName }),
        });
      } catch (err) {
        this.logger.error({ err, userId: user.id }, 'Failed to send password changed email');
      }
    }
  }

  private invalidToken() {
    return new AppException(
      'AUTH_RESET_TOKEN_INVALID',
      'Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn. Vui lòng yêu cầu liên kết mới',
      HttpStatus.BAD_REQUEST,
    );
  }
}
