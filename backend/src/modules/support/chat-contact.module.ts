import { Module } from '@nestjs/common';
import { ChatMessageRepository } from './repository/chat-message.repository';
import { ChatContactService } from './service/chat-contact.service';

// Contact evidence is needed by technician workflow in both process roles.
@Module({
  providers: [ChatMessageRepository, ChatContactService],
  exports: [ChatMessageRepository, ChatContactService],
})
export class ChatContactModule {}
