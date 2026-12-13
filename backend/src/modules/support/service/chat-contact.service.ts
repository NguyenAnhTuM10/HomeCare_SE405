import { Injectable } from '@nestjs/common';
import type { DbClient } from '../../../common/prisma/prisma.service';
import { ChatMessageRepository } from '../repository/chat-message.repository';

@Injectable()
export class ChatContactService {
  constructor(private readonly messages: ChatMessageRepository) {}

  /** Bằng chứng liên hệ xuất phát từ tin nhắn đã lưu của KTV phụ trách, không từ dữ liệu app khai báo. */
  latestTechnicianContact(bookingId: string, technicianId: string, tx: DbClient) {
    return this.messages.findLatestTechnicianMessage({ bookingId, technicianId }, tx);
  }
}
