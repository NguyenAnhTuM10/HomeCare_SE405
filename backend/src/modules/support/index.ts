/**
 * Public API of the support module. Other modules import ONLY from here:
 *   import { SupportModule, ChatService } from '../support';
 * `ChatService.getContactViolationCount(userId)` counts a user's attempts to share contact details.
 *
 * Support tickets (HC-59): import `SupportTicketsModule` (both process roles) to use
 * `SupportTicketService` (`postBotMessage`, `handoffToStaff`, `getBotContext`, `create`) and
 * `SupportBotSwitch` (`enable()` when a bot answers tickets). Spec: docs/specs/support.md.
 *
 * `SupportWorkerModule` (worker role only) reacts to `dispute.resolved` (HC-119) and `booking.review_submitted`
 * (HC-124).
 */
export { SupportModule, SupportWorkerModule } from './support.module';
export { ChatService } from './service/chat.service';
export { ChatContactModule } from './chat-contact.module';
export { ChatContactService } from './service/chat-contact.service';
export { SupportTicketsModule } from './support-tickets.module';
export { SupportTicketService } from './service/support-ticket.service';
export { SupportBotSwitch } from './service/support-bot.switch';
// HC-129: KPI khiếu nại đọc qua cổng công khai này.
export { DisputeMetricsService } from './service/dispute-metrics.service';
