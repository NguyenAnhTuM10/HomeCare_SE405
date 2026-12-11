import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { AppConfig } from '../config/app-config';

export interface ResetLinkMail {
  to: string;
  fullName: string;
  /** Absolute link the user opens; carries the one-time token in the query string. */
  resetUrl: string;
  expiresInMinutes: number;
}

/** Mail that only needs to greet the user or tell them about a security-relevant change. */
export interface AccountMail {
  to: string;
  fullName: string;
}

interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
  html: string;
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
  sendResetLink(mail: ResetLinkMail): Promise<boolean> {
    const subject = 'Đặt lại mật khẩu HomeCare';
    return this.send({
      to: mail.to,
      subject,
      text: [
        `Xin chào ${mail.fullName},`,
        '',
        'Bạn (hoặc ai đó) vừa yêu cầu đặt lại mật khẩu cho tài khoản HomeCare của bạn.',
        `Mở liên kết sau để chọn mật khẩu mới (chỉ dùng được một lần, hết hạn sau ${mail.expiresInMinutes} phút):`,
        mail.resetUrl,
        '',
        'Nếu không phải bạn, hãy bỏ qua email này — mật khẩu hiện tại vẫn giữ nguyên.',
      ].join('\n'),
      html: [
        `<p>Xin chào ${escapeHtml(mail.fullName)},</p>`,
        '<p>Bạn (hoặc ai đó) vừa yêu cầu đặt lại mật khẩu cho tài khoản HomeCare của bạn.</p>',
        `<p><a href="${escapeHtml(mail.resetUrl)}">Chọn mật khẩu mới</a> — liên kết chỉ dùng được một lần và hết hạn sau ${mail.expiresInMinutes} phút.</p>`,
        '<p>Nếu không phải bạn, hãy bỏ qua email này — mật khẩu hiện tại vẫn giữ nguyên.</p>',
      ].join('\n'),
    });
  }

  /** Sent once, right after self-registration succeeds. */
  sendWelcome(mail: AccountMail): Promise<boolean> {
    return this.send({
      to: mail.to,
      subject: 'Chào mừng bạn đến với HomeCare',
      text: [
        `Xin chào ${mail.fullName},`,
        '',
        `Tài khoản HomeCare của bạn đã được tạo với email ${mail.to}.`,
        'Từ giờ bạn có thể đặt dịch vụ dọn dẹp, sửa chữa và bảo trì thiết bị ngay trong ứng dụng.',
        '',
        'Nếu không phải bạn đăng ký, hãy bỏ qua email này và liên hệ hỗ trợ để xoá tài khoản.',
      ].join('\n'),
      html: [
        `<p>Xin chào ${escapeHtml(mail.fullName)},</p>`,
        `<p>Tài khoản HomeCare của bạn đã được tạo với email ${escapeHtml(mail.to)}.</p>`,
        '<p>Từ giờ bạn có thể đặt dịch vụ dọn dẹp, sửa chữa và bảo trì thiết bị ngay trong ứng dụng.</p>',
        '<p>Nếu không phải bạn đăng ký, hãy bỏ qua email này và liên hệ hỗ trợ để xoá tài khoản.</p>',
      ].join('\n'),
    });
  }

  /** Sent after a signed-in user changes their own password; every other device is signed out. */
  sendPasswordChanged(mail: AccountMail): Promise<boolean> {
    return this.send({
      to: mail.to,
      subject: 'Mật khẩu HomeCare của bạn vừa được thay đổi',
      text: [
        `Xin chào ${mail.fullName},`,
        '',
        `Mật khẩu của tài khoản HomeCare (${mail.to}) vừa được thay đổi.`,
        'Mọi thiết bị khác đã được đăng xuất để bảo vệ tài khoản của bạn.',
        '',
        'Nếu không phải bạn, hãy đặt lại mật khẩu ngay và liên hệ hỗ trợ.',
      ].join('\n'),
      html: [
        `<p>Xin chào ${escapeHtml(mail.fullName)},</p>`,
        `<p>Mật khẩu của tài khoản HomeCare (${escapeHtml(mail.to)}) vừa được thay đổi.</p>`,
        '<p>Mọi thiết bị khác đã được đăng xuất để bảo vệ tài khoản của bạn.</p>',
        '<p>Nếu không phải bạn, hãy đặt lại mật khẩu ngay và liên hệ hỗ trợ.</p>',
      ].join('\n'),
    });
  }

  private async send(mail: OutgoingMail): Promise<boolean> {
    if (!this.transport) {
      this.logger.warn(
        { to: mail.to, subject: mail.subject },
        'SMTP not configured — email skipped',
      );
      return false;
    }
    await this.transport.sendMail({ from: this.config.get('SMTP_FROM'), ...mail });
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
