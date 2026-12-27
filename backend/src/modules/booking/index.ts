// Cổng công khai duy nhất của module booking: module khác chỉ được import từ file này (ESLint ép).
// Chỉ lộ service + các kiểu actor/context; repository và bảng luật là chi tiết nội bộ.
export { BookingModule } from './booking.module';
export { BookingTransitionService } from './service/booking-transition.service';
// HC-118: Support gọi lệnh tạo ca làm lại qua cổng công khai của Booking.
// Công cụ trình bày dời đơn mẫu về chỗ đang đứng.
export { BookingDemoService } from './service/booking-demo.service';
export { BookingWarrantyService } from './service/booking-warranty.service';
// Spec resale §9: cổng transaction đặt lịch và cộng phí cho module resale.
export { BookingInspectionService } from './service/booking-inspection.service';
export { InspectionQuoteGate } from './client/inspection-quote.gate';
export { RepairQuoteService } from './service/repair-quote.service';
// HC-57: worker payments đọc G qua BookingQueryService, giữ truy vấn trong booking theo quy tắc 1.
export {
  BookingQueryService,
  type AdminKpiBookingFact,
  type BookingChatContext,
  type BookingDisputeContext,
  type BookingWorkflowContext,
} from './service/booking-query.service';
// HC-105: payments dùng kiểu snapshot của ngữ cảnh đã khóa, không truy cập repository booking.
export type { BookingCashPaymentContext } from './repository/booking.repository';
export type { ActorKind, TransitionActor, TransitionContext } from './domain/booking.state';
export { isFreeRedo } from './domain/booking.state';
export { isPayable } from './domain/payable.policy';
// Xem thợ trống và đặt lịch phải nhận cùng một khoảng giờ, nên dùng chung một hàm.
export { getBookingStart } from './domain/booking-schedule.policy';
export {
  lockDispatchBooking,
  dispatchQueue,
  dispatchHistory,
  dispatchDropHistory,
} from './repository/dispatch-query';
