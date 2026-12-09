import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { createTransport } from 'nodemailer';
import { AppConfig } from '../../common/config/app-config';

/** Messages sent at the same time; the rest wait for a free connection. */
export const MAIL_MAX_CONNECTIONS = 5;

export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
}

/**
 * Sends email over SMTP (`SMTP_URL`, from `MAIL_FROM`). Dev and CI default to Mailpit.
 * Lives in the shared kernel so any module can send mail without importing another module:
 * notifications (HC-44) and the password reset of identity (HC-22).
 */
@Injectable()
export class MailService implements OnApplicationShutdown {
  private readonly transport: ReturnType<typeof createTransport>;

  constructor(config: AppConfig) {
    this.transport = createTransport(
      {
        url: config.get('SMTP_URL'),
        // Providers cap connections per account
        pool: true,
        maxConnections: MAIL_MAX_CONNECTIONS,
        // Give up on a dead server in well under a minute instead of nodemailer's 2 to 10 minutes
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 20_000,
      },
      { from: config.get('MAIL_FROM') },
    );
  }

  /**
   * Rejects when the SMTP server did not accept the message, so the caller can retry. The error
   * keeps only nodemailer's code and the SMTP status: the server's reply usually quotes the
   * recipient, and callers log the error.
   */
  async send(mail: OutgoingMail): Promise<void> {
    try {
      await this.transport.sendMail(mail);
    } catch (err) {
      const { code, responseCode } = err as { code?: string; responseCode?: number };
      throw new Error(
        `SMTP send failed: ${code ?? 'ERROR'}${responseCode ? ` ${responseCode}` : ''}`,
      );
    }
  }

  onApplicationShutdown(): void {
    this.transport.close();
  }
}
