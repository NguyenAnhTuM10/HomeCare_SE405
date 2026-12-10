import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { AppConfig } from '../config/app-config';

export interface PasswordResetMail {
  to: string;
  fullName: string;
  /** Absolute link the user opens; carries the one-time token in the query string. */
  resetUrl: string;
  expiresInMinutes: number;
}

/**
 * HC-22 — transactional email (shared kernel, no business module imports).
 * Dev/staging point SMTP_HOST at Mailpit (infra/docker-compose.yml, UI on :8025).
 * Without SMTP_HOST the service logs the mail instead of sending it, so unit tests and CI
 * never need an SMTP server.
 */
@Injectable()
export class MailService implements OnModuleInit {
  private readonly logger = new Logger(MailService.name);
  private transport: Transporter | null = null;

  constructor(private readonly config: AppConfig) {}

  onModuleInit(): void {
    const host = this.config.get('SMTP_HOST');
    if (!host) {
      this.logger.warn('SMTP_HOST is not set — outgoing email is logged and skipped');
      return;
    }
    this.transport = nodemailer.createTransport({
      host,
      port: this.config.get('SMTP_PORT'),
      secure: false,
      // Mailpit and most relays in staging accept plain SMTP; a real relay adds auth over TLS here.
    });
  }

  /** Returns false when no SMTP is configured. Throws when the SMTP server rejects the mail. */
  async sendPasswordReset(mail: PasswordResetMail): Promise<boolean> {
    const subject = 'Đặt lại mật khẩu HomeCare';
    const text = [
      `Xin chào ${mail.fullName},`,
      '',
      'Bạn (hoặc ai đó) vừa yêu cầu đặt lại mật khẩu cho tài khoản HomeCare của bạn.',
      `Mở liên kết sau để chọn mật khẩu mới (chỉ dùng được một lần, hết hạn sau ${mail.expiresInMinutes} phút):`,
      mail.resetUrl,
      '',
      'Nếu không phải bạn, hãy bỏ qua email này — mật khẩu hiện tại vẫn giữ nguyên.',
    ].join('\n');

    if (!this.transport) {
      this.logger.warn({ to: mail.to }, 'SMTP not configured — password reset email skipped');
      return false;
    }

    await this.transport.sendMail({
      from: this.config.get('SMTP_FROM'),
      to: mail.to,
      subject,
      text,
      html: [
        `<p>Xin chào ${escapeHtml(mail.fullName)},</p>`,
        '<p>Bạn (hoặc ai đó) vừa yêu cầu đặt lại mật khẩu cho tài khoản HomeCare của bạn.</p>',
        `<p><a href="${escapeHtml(mail.resetUrl)}">Chọn mật khẩu mới</a> — liên kết chỉ dùng được một lần và hết hạn sau ${mail.expiresInMinutes} phút.</p>`,
        '<p>Nếu không phải bạn, hãy bỏ qua email này — mật khẩu hiện tại vẫn giữ nguyên.</p>',
      ].join('\n'),
    });
    return true;
  }
}

/** The display name is user input (registration); never inject it into HTML raw. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
