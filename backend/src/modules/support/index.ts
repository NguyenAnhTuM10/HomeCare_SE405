/**
 * Public API of the support module. Other modules import ONLY from here:
 *   import { SupportModule, ChatService } from '../support';
 * `ChatService.getContactViolationCount(userId)` counts a user's attempts to share contact details.
 *
 * Support tickets (HC-59): import `SupportTicketsModule` (both process roles) to use
 * `SupportTicketService` (`postBotMessage`, `handoffToStaff`, `getBotContext`, `create`) and
 * `SupportBotSwitch` (`enable()` when a bot answers tickets). Spec: docs/specs/support.md.
 */
export { SupportModule } from './support.module';
// HC-63: worker nạp module này để tự mở khiếu nại khi tiền mặt lệch.
export { SupportWorkerModule } from './support-worker.module';
export { ChatService } from './service/chat.service';
export { ChatContactModule } from './chat-contact.module';
export { ChatContactService } from './service/chat-contact.service';
export { SupportTicketsModule } from './support-tickets.module';
export { SupportTicketService } from './service/support-ticket.service';
export { SupportBotSwitch } from './service/support-bot.switch';
