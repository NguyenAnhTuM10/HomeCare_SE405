/**
 * Layer processor: worker gửi thư kết quả đơn KTV theo spec đơn KTV §2.
 * Đọc đơn từ database rồi mới soạn thư. Lỗi SMTP được ném ra để hàng đợi thử lại; thử lại sau khi thư đã
 * tới nơi thì người nhận có thể thấy hai thư giống nhau, chấp nhận được.
 */
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { MailService } from '../../../infra/mail';
import { IdempotentProcessor } from '../../../infra/queue';
import { TechnicianApplicationRepository } from '../repository/technician-application.repository';
import { APPLICATION_MAIL, applicationMailSchema } from './application-mail.job';

@Injectable()
export class ApplicationMailProcessor extends IdempotentProcessor<typeof applicationMailSchema> {
  readonly queueName = APPLICATION_MAIL.queueName;
  readonly schema = applicationMailSchema;

  constructor(
    private readonly applications: TechnicianApplicationRepository,
    private readonly mail: MailService,
  ) {
    super();
  }

  protected async handle({ applicationId }: z.output<typeof applicationMailSchema>) {
    const row = await this.applications.find(applicationId);
    if (!row || row.status === 'PENDING') return;
    if (row.status === 'APPROVED') {
      await this.mail.send({
        to: row.email,
        subject: 'HomeCare đã duyệt đơn kỹ thuật viên',
        text: [
          `Xin chào ${row.fullName},`,
          '',
          `Mã kỹ thuật viên của bạn: ${row.technicianCode}`,
          'Mở ứng dụng HomeCare, bấm Quên mật khẩu và nhập địa chỉ email này để đặt mật khẩu.',
          'Sau khi đặt mật khẩu, dùng mã kỹ thuật viên để đăng nhập.',
        ].join('\n'),
      });
      return;
    }
    await this.mail.send({
      to: row.email,
      subject: 'Kết quả đơn đăng ký kỹ thuật viên HomeCare',
      text: [
        `Xin chào ${row.fullName},`,
        '',
        'Đơn đăng ký của bạn chưa được duyệt.',
        `Lý do: ${row.rejectReason ?? ''}`,
        'Bạn có thể nộp đơn lại trong ứng dụng.',
      ].join('\n'),
    });
  }
}
