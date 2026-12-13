/**
 * Public API of the support module. Other modules import ONLY from here:
 *   import { SupportModule, ChatService } from '../support';
 * `ChatService.getContactViolationCount(userId)` counts a user's attempts to share contact details.
 */
export { SupportModule } from './support.module';
export { ChatService } from './service/chat.service';
export { ChatContactModule } from './chat-contact.module';
export { ChatContactService } from './service/chat-contact.service';
