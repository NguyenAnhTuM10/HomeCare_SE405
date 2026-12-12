import { Injectable } from '@nestjs/common';
import { ChatMessageRepository } from '../repository/chat-message.repository';

@Injectable()
export class ChatContactService {
  constructor(private readonly messages: ChatMessageRepository) {}

  /** Bằng chứng liên hệ xuất phát từ tin nhắn đã lưu của KTV phụ trách, không từ dữ liệu app khai báo. */
  async latestTechnicianContactAt(bookingId: string, technicianId: string): Promise<Date | null> {
    const message = await this.messages.findLatestTechnicianMessage({ bookingId, technicianId });
    return message?.createdAt ?? null;
  }
}
