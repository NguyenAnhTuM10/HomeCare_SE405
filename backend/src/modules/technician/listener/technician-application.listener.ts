/** Listener worker gửi kết quả xét duyệt theo spec đơn KTV §2. */
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { z } from 'zod';
import { MailService } from '../../../infra/mail';
import { maskApplicationText } from '../mapper/technician-application.mapper';
import { TechnicianApplicationRepository } from '../repository/technician-application.repository';

const decisionEvent = z.object({ applicationId: z.uuid() }).strict();

@Injectable()
export class TechnicianApplicationListener {
  constructor(
    private readonly applications: TechnicianApplicationRepository,
    private readonly mail: MailService,
  ) {}

  @OnEvent('technician.application_decided', { promisify: true, suppressErrors: false })
  async onDecided(payload: unknown): Promise<void> {
    const event = decisionEvent.safeParse(payload);
    if (!event.success) throw new Error('Sự kiện quyết định đơn KTV không hợp lệ');
    const row = await this.applications.find(event.data.applicationId);
    if (!row || row.status === 'PENDING') return;

    // Outbox có thể giao lại; gửi lại email được chấp nhận. Lỗi SMTP để relay thử lại.
    if (row.status === 'APPROVED') {
      await this.mail.send({
        to: row.email,
        subject: 'HomeCare đã duyệt đơn kỹ thuật viên',
        text: [
          `Mã kỹ thuật viên của bạn: ${row.technicianCode}`,
          'Mở ứng dụng HomeCare, bấm Quên mật khẩu và nhập địa chỉ email này để đặt mật khẩu.',
          'Sau khi đặt mật khẩu, dùng mã kỹ thuật viên để đăng nhập.',
        ].join('\n'),
      });
    } else {
      await this.mail.send({
        to: row.email,
        subject: 'Kết quả đơn đăng ký kỹ thuật viên HomeCare',
        text: `Đơn đăng ký của bạn chưa được duyệt.\nLý do: ${maskApplicationText(row.rejectReason ?? '')}\nBạn có thể nộp đơn lại trong ứng dụng.`,
      });
    }
  }
}
