// Cổng công khai duy nhất của module booking: module khác chỉ được import từ file này (ESLint ép).
// Chỉ lộ service + các kiểu actor/context; repository và bảng luật là chi tiết nội bộ.
export { BookingModule } from './booking.module';
export { BookingTransitionService } from './service/booking-transition.service';
export {
  BookingQueryService,
  type BookingChatContext,
  type BookingWorkflowContext,
} from './service/booking-query.service';
export type { ActorKind, TransitionActor, TransitionContext } from './domain/booking.state';
