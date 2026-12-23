/**
 * Layer domain (HC-18, PR #36): bảng trạng thái (State table) của booking, thuần logic, không đụng DB.
 * Mô tả luật ở docs/specs/luong-nghiep-vu.md mục 4 và ADR-0009 (khách trả khi việc xong).
 * BookingTransitionService gọi assertTransition() trước khi ghi; BookingRepository đọc nhóm trạng thái giữ lịch (HC-33 vòng 1).
 * HC-118: quy định ngoại lệ cho ca bảo hành miễn phí ở mục 5.8.
 */
import { requiredJobChecklist } from '@homecare/shared';
import type { BookingStatus, CancelReasonCode, ServiceDomain } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { hasTwoHoursRemaining } from './booking-change.policy';

// Theo docs/specs/luong-nghiep-vu.md mục 4 và 5.3 (BKG-4), lịch đã gán chiếm khung giờ của KTV.
// WORK_DONE vẫn giữ khung giờ đã đặt vì booking còn chờ xác nhận thanh toán để hoàn tất.
export const TECHNICIAN_OCCUPYING_BOOKING_STATUSES: readonly BookingStatus[] = [
  'ASSIGNED',
  'EN_ROUTE',
  'ARRIVED',
  'IN_PROGRESS',
  'WORK_DONE',
];

// Bốn loại người thực hiện: khách, KTV, admin, hệ thống (job/IPN/geofence). Khớp enum BookingActorKind trong DB.
export type ActorKind = 'CUSTOMER' | 'TECHNICIAN' | 'ADMIN' | 'SYSTEM';

export type TransitionActor = { kind: ActorKind; id?: string };

// Ảnh chụp các trường của booking mà guard cần đọc (không phụ thuộc kiểu Prisma -> domain thuần).
export interface BookingSnapshot {
  status: BookingStatus;
  customerId: string;
  technicianId: string | null;
  scheduledStart: Date;
  // Ảnh chụp chỉ phục vụ luật chung có thể thiếu dữ liệu bảo hành; khi thiếu vẫn áp dụng luật ca thường.
  parentBookingId?: string | null;
  total?: number;
}

/** Trusted server facts, never bind this context directly to an HTTP body. */
// Các cờ (photosComplete, paymentConfirmed...) do service khác tự tính từ DB rồi truyền vào;
// client không được tự gửi (luật "server là nguồn sự thật", CLAUDE.md quy tắc 2).
// expectedVersion: nếu có, dùng cho khóa lạc quan (so với booking.version).
export interface TransitionContext {
  technicianId?: string;
  rescheduling?: boolean;
  dispatchSuspended?: boolean;
  reason?: string;
  cancelReasonCode?: CancelReasonCode;
  manualArrival?: boolean;
  serviceDomain?: ServiceDomain;
  quoteDecided?: boolean;
  inspectionOnly?: boolean;
  checkedItems?: readonly string[];
  photosComplete?: boolean;
  // Spec resale §6.1: cờ tin cậy do caller kiểm tra phiếu đã nộp.
  inspectionReported?: boolean;
  paymentConfirmed?: boolean;
  expectedVersion?: number;
}

export interface TransitionGuardInput {
  booking: BookingSnapshot;
  to: BookingStatus;
  actor: TransitionActor;
  ctx: TransitionContext;
  now: Date;
}

// Guard = hàm thuần: đạt thì return, không đạt thì ném AppException (fail-closed).
export type TransitionGuard = (input: TransitionGuardInput) => void;

// Một dòng của bảng trạng thái: từ -> đến, ai được làm (actors), điều kiện chung (guards),
// và điều kiện riêng theo từng loại actor (actorGuards).
export interface TransitionRule {
  from: BookingStatus;
  to: BookingStatus;
  actors: readonly ActorKind[];
  guards: readonly TransitionGuard[];
  actorGuards?: Partial<Record<ActorKind, readonly TransitionGuard[]>>;
}

// Ba hàm lỗi dưới đây gom mã lỗi + HTTP status một chỗ: 400 thiếu điều kiện, 403 sai quyền, 400 thiếu lý do.
const guardFailed = (message = 'Chưa đủ điều kiện chuyển trạng thái') => {
  throw new AppException('BOOKING_GUARD_FAILED', message, 400);
};

const forbidden = () => {
  throw new AppException(
    'BOOKING_TRANSITION_FORBIDDEN',
    'Bạn không có quyền chuyển trạng thái này',
    403,
  );
};

const reasonRequired = () => {
  throw new AppException('BOOKING_REASON_REQUIRED', 'Vui lòng cung cấp lý do', 400);
};

// Luật sở hữu (chống IDOR/leo quyền): khách chỉ đụng booking của mình, KTV chỉ đụng booking được gán cho mình.
// Ngoại lệ: lúc KTV nhận offer (PENDING_DISPATCH -> ASSIGNED) booking chưa có KTV nên so với ctx.technicianId
// (do dispatch gán). Actor không phải SYSTEM mà thiếu id thì từ chối.
export function requireOwnership({ booking, to, actor, ctx }: TransitionGuardInput): void {
  if (actor.kind !== 'SYSTEM' && !actor.id) forbidden();
  if (actor.kind === 'CUSTOMER' && actor.id !== booking.customerId) forbidden();
  if (actor.kind === 'TECHNICIAN') {
    const acceptingOffer = booking.status === 'PENDING_DISPATCH' && to === 'ASSIGNED';
    if (
      acceptingOffer
        ? ctx.technicianId && actor.id !== ctx.technicianId
        : actor.id !== booking.technicianId
    )
      forbidden();
  }
}

// Mục 4 dòng PENDING_DISPATCH -> ASSIGNED: "KTV không bị tạm ngưng nhận việc" (nợ quá hạn mức, ADR-0009 mục 3).
// Fail-closed: chỉ qua khi dispatchSuspended === false rõ ràng; thiếu dữ liệu coi như không đủ điều kiện.
export function requireDispatchEligibleTechnician({ ctx, actor }: TransitionGuardInput): void {
  if (actor.kind === 'ADMIN' && !ctx.reason?.trim()) reasonRequired();
  if (!ctx.technicianId || ctx.dispatchSuspended !== false) guardFailed();
}

// Mục 4 dòng ASSIGNED -> EN_ROUTE: chỉ được xuất phát trong vòng 3 giờ trước giờ hẹn (3 * 3600000 ms).
export function withinDepartureWindow({ booking, now }: TransitionGuardInput): void {
  const remaining = booking.scheduledStart.getTime() - now.getTime();
  // Nói rõ luật, vì app hiện nguyên câu này cho KTV bấm "Đang di chuyển" quá sớm.
  if (!(remaining <= 3 * 3600000))
    guardFailed('Chỉ có thể bắt đầu di chuyển trong vòng 3 giờ trước giờ hẹn');
}

// Mục 4 dòng ASSIGNED -> PENDING_DISPATCH: KTV bỏ việc phải có lý do (để tính tỷ lệ bỏ việc, BKG-8).
export function requireReason({ ctx }: TransitionGuardInput): void {
  if (!ctx.reason?.trim()) reasonRequired();
}

export function requireRescheduleWindow({ booking, ctx, now }: TransitionGuardInput): void {
  if (!ctx.rescheduling || !hasTwoHoursRemaining(booking.scheduledStart, now)) guardFailed();
}

// Mục 4 dòng * -> CANCELLED: "lưu mã lý do" (CancelReasonCode) để tính phí hủy ở mục 5.7.
export function requireCancelReason({ ctx }: TransitionGuardInput): void {
  if (!ctx.cancelReasonCode) reasonRequired();
}

export function isFreeRedo({
  parentBookingId,
  total,
}: Pick<BookingSnapshot, 'parentBookingId' | 'total'>): boolean {
  return parentBookingId != null && total === 0;
}

// Mục 4 dòng ARRIVED -> IN_PROGRESS (BKG-1): vệ sinh được làm ngay; sửa chữa/thiết bị phải có báo giá đã duyệt
// Thiếu serviceDomain thì từ chối (fail-closed).
// HC-118, mục 5.8: ca làm lại miễn phí được bắt đầu mà không cần báo giá.
export function requireQuoteDecision({ booking, ctx }: TransitionGuardInput): void {
  if (isFreeRedo(booking)) return;
  // Spec resale §6.1: giá kiểm định đã chốt khi đặt, nên KTV có thể bắt đầu ngay.
  if (ctx.serviceDomain === 'CLEANING' || ctx.serviceDomain === 'INSPECTION') return;
  if (!ctx.serviceDomain || ctx.quoteDecided !== true) guardFailed();
}

const requireChecklist: TransitionGuard = ({ ctx }) => {
  if (!requiredJobChecklist.every((item) => ctx.checkedItems?.includes(item.id))) {
    throw new AppException(
      'TECHNICIAN_CHECKLIST_INCOMPLETE',
      'Hãy tích đủ các mục kiểm tra bắt buộc.',
      400,
    );
  }
};

// Mục 4 dòng IN_PROGRESS -> WORK_DONE (TEC-1): phải đủ ảnh trước/sau mới được báo xong.
export function requirePhotos({ ctx }: TransitionGuardInput): void {
  if (ctx.photosComplete !== true) guardFailed();
}

// Spec resale §6.1: ảnh minh chứng không thay cho phiếu đã nộp của lịch kiểm định.
function requireInspectionReport({ ctx }: TransitionGuardInput): void {
  if (ctx.serviceDomain === 'INSPECTION' && ctx.inspectionReported !== true)
    guardFailed('Nộp phiếu kiểm định trước khi báo xong');
}

// Mục 4 dòng WORK_DONE -> COMPLETED (PAY-6, ADR-0009 mục 2): khi IPN thành công hoặc KTV được gán xác nhận đã thu tiền mặt.
export function requirePaymentConfirmed({ booking, ctx }: TransitionGuardInput): void {
  // HC-118, mục 5.8: SYSTEM được hoàn tất ca làm lại miễn phí ngay sau khi KTV báo xong.
  if (ctx.paymentConfirmed !== true && !isFreeRedo(booking)) guardFailed();
}

// Mục 4 dòng EN_ROUTE -> ARRIVED (TEC-2): KTV tự báo đã đến chỉ khi GPS yếu và bị gắn cờ manualArrival; bình thường do hệ thống (geofence 100 m).
export function requireManualArrivalFlag({ ctx }: TransitionGuardInput): void {
  if (ctx.manualArrival !== true) forbidden();
}

// Mục 4 + 5.7 dòng ARRIVED -> CANCELLED: KTV chỉ được hủy với lý do khách vắng (CUSTOMER_NO_SHOW), không hủy tùy ý.
export function requireNoShowReason({ ctx }: TransitionGuardInput): void {
  if (ctx.cancelReasonCode !== 'CUSTOMER_NO_SHOW') guardFailed();
}

// [Không phải GoF State] Đây là state machine dạng BẢNG (luật là dữ liệu + hàm guard), không phải GoF State
// (mỗi trạng thái một class). Chọn dạng bảng vì: luật nằm một chỗ, đối chiếu từng dòng với spec
// luong-nghiep-vu mục 4 được, và unit test duyệt cả bảng dễ hơn nhiều class rời.
// STATE TABLE pattern: toàn bộ luật chuyển trạng thái là dữ liệu (mảng), không phải chuỗi if/else rải rác.
// Chuyển trạng thái nào không có dòng ở đây thì bị từ chối (deny by default). Bảng gốc: luong-nghiep-vu.md mục 4.
export const transitionRules: readonly TransitionRule[] = [
  // KTV nhận offer hoặc admin gán. Cần đúng KTV (ownership) và KTV không bị tạm ngưng nhận việc.
  {
    from: 'PENDING_DISPATCH',
    to: 'ASSIGNED',
    actors: ['TECHNICIAN', 'ADMIN'],
    guards: [requireOwnership, requireDispatchEligibleTechnician],
  },

  // KTV bỏ việc: có lý do, booking quay về hàng chờ điều phối (service gỡ technicianId).
  {
    from: 'ASSIGNED',
    to: 'PENDING_DISPATCH',
    actors: ['TECHNICIAN', 'CUSTOMER'],
    guards: [requireOwnership],
    actorGuards: { TECHNICIAN: [requireReason], CUSTOMER: [requireRescheduleWindow] },
  },

  // KTV xuất phát: chỉ trong 3 giờ trước giờ hẹn.
  {
    from: 'ASSIGNED',
    to: 'EN_ROUTE',
    actors: ['TECHNICIAN'],
    guards: [requireOwnership, withinDepartureWindow],
  },

  // Hệ thống (geofence) báo đã đến; KTV tự báo chỉ khi GPS yếu và có cờ manualArrival (actorGuards).
  {
    from: 'EN_ROUTE',
    to: 'ARRIVED',
    actors: ['TECHNICIAN', 'SYSTEM'],
    guards: [requireOwnership],
    actorGuards: { TECHNICIAN: [requireManualArrivalFlag] },
  },

  // Bắt đầu làm: vệ sinh ngay, sửa chữa cần báo giá đã được quyết định (BKG-1).
  {
    from: 'ARRIVED',
    to: 'IN_PROGRESS',
    actors: ['TECHNICIAN'],
    guards: [requireOwnership, requireQuoteDecision],
  },

  {
    from: 'ARRIVED',
    to: 'WORK_DONE',
    actors: ['TECHNICIAN'],
    guards: [
      requireOwnership,
      ({ ctx }) => {
        if (!ctx.inspectionOnly) guardFailed();
      },
      requireChecklist,
    ],
  },
  // KTV báo xong: bắt buộc đủ ảnh trước/sau (TEC-1).
  {
    from: 'IN_PROGRESS',
    to: 'WORK_DONE',
    actors: ['TECHNICIAN'],
    guards: [requireOwnership, requirePhotos, requireChecklist, requireInspectionReport],
  },

  // SYSTEM hoàn tất lịch sau khi cổng báo thành công hoặc KTV được gán xác nhận đã thu (PAY-6).
  {
    from: 'WORK_DONE',
    to: 'COMPLETED',
    actors: ['SYSTEM'],
    guards: [requireOwnership, requirePaymentConfirmed],
  },

  // Hủy khi chưa có KTV: vẫn bắt buộc mã lý do để phân biệt khách hủy và điều phối thất bại.
  {
    from: 'PENDING_DISPATCH',
    to: 'CANCELLED',
    actors: ['CUSTOMER', 'ADMIN', 'SYSTEM'],
    guards: [requireOwnership, requireCancelReason],
  },

  // Hủy khi đã có KTV nhưng chưa xuất phát; KTV không có quyền hủy ở bước này (phải dùng 'bỏ việc').
  {
    from: 'ASSIGNED',
    to: 'CANCELLED',
    actors: ['CUSTOMER', 'ADMIN', 'SYSTEM'],
    guards: [requireOwnership, requireCancelReason],
  },

  // Hủy khi KTV đang đi: có phí hủy muộn (mục 5.7); KTV không tự hủy.
  {
    from: 'EN_ROUTE',
    to: 'CANCELLED',
    actors: ['CUSTOMER', 'ADMIN', 'SYSTEM'],
    guards: [requireOwnership, requireCancelReason],
  },

  // Khách vắng: KTV được hủy nhưng chỉ với lý do CUSTOMER_NO_SHOW (requireNoShowReason qua actorGuards); có phí.
  {
    from: 'ARRIVED',
    to: 'CANCELLED',
    actors: ['CUSTOMER', 'TECHNICIAN', 'ADMIN', 'SYSTEM'],
    guards: [requireOwnership, requireCancelReason],
    actorGuards: { TECHNICIAN: [requireNoShowReason] },
  },
];

// Cổng kiểm duy nhất: tìm dòng luật -> kiểm actor -> chạy guard chung -> chạy guard riêng theo actor.
// Không có dòng khớp = BOOKING_INVALID_TRANSITION; sai actor = BOOKING_TRANSITION_FORBIDDEN (403).
export function assertTransition(
  booking: BookingSnapshot,
  to: BookingStatus,
  actor: TransitionActor,
  ctx: TransitionContext,
  now: Date = new Date(),
): void {
  // Tra bảng theo cặp (from, to); trạng thái cuối COMPLETED/CANCELLED không có dòng nào đi ra nên không chuyển tiếp được.
  const rule = transitionRules.find((r) => r.from === booking.status && r.to === to);
  if (!rule)
    throw new AppException(
      'BOOKING_INVALID_TRANSITION',
      'Không thể chuyển sang trạng thái này',
      400,
    );

  if (!rule.actors.includes(actor.kind)) forbidden();

  const input = { booking, to, actor, ctx, now };
  // Thứ tự: guard chung trước, guard riêng của actor sau (vd KTV tự báo ARRIVED phải có cờ manualArrival).
  for (const guard of rule.guards) guard(input);
  for (const guard of rule.actorGuards?.[actor.kind] ?? []) guard(input);
}
