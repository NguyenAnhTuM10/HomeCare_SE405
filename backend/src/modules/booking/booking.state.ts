import { HttpStatus } from '@nestjs/common';
import type { BookingStatus, CancelReasonCode, ServiceDomain } from '@homecare/shared';
import { AppException } from '../../common/http/app.exception';

export type ActorKind = 'CUSTOMER' | 'TECHNICIAN' | 'ADMIN' | 'SYSTEM';

export type TransitionActor = { kind: ActorKind; id?: string };

export interface BookingSnapshot {
  status: BookingStatus;
  customerId: string;
  technicianId: string | null;
  scheduledStart: Date;
}

/** Trusted server facts, never bind this context directly to an HTTP body. */
export interface TransitionContext {
  technicianId?: string;
  dispatchSuspended?: boolean;
  reason?: string;
  cancelReasonCode?: CancelReasonCode;
  manualArrival?: boolean;
  serviceDomain?: ServiceDomain;
  quoteDecided?: boolean;
  photosComplete?: boolean;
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

export type TransitionGuard = (input: TransitionGuardInput) => void;

export interface TransitionRule {
  from: BookingStatus;
  to: BookingStatus;
  actors: readonly ActorKind[];
  guards: readonly TransitionGuard[];
  actorGuards?: Partial<Record<ActorKind, readonly TransitionGuard[]>>;
}

const guardFailed = () => {
  throw new AppException(
    'BOOKING_GUARD_FAILED',
    'Chưa đủ điều kiện chuyển trạng thái',
    HttpStatus.BAD_REQUEST,
  );
};

const forbidden = () => {
  throw new AppException(
    'BOOKING_TRANSITION_FORBIDDEN',
    'Bạn không có quyền chuyển trạng thái này',
    HttpStatus.FORBIDDEN,
  );
};

const reasonRequired = () => {
  throw new AppException(
    'BOOKING_REASON_REQUIRED',
    'Vui lòng cung cấp lý do',
    HttpStatus.BAD_REQUEST,
  );
};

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

export function requireDispatchEligibleTechnician({ ctx }: TransitionGuardInput): void {
  if (!ctx.technicianId || ctx.dispatchSuspended !== false) guardFailed();
}

export function withinDepartureWindow({ booking, now }: TransitionGuardInput): void {
  const remaining = booking.scheduledStart.getTime() - now.getTime();
  if (!(remaining <= 3 * 3600000)) guardFailed();
}

export function requireReason({ ctx }: TransitionGuardInput): void {
  if (!ctx.reason?.trim()) reasonRequired();
}

export function requireCancelReason({ ctx }: TransitionGuardInput): void {
  if (!ctx.cancelReasonCode) reasonRequired();
}

export function requireQuoteDecision({ ctx }: TransitionGuardInput): void {
  if (!ctx.serviceDomain || (ctx.serviceDomain !== 'CLEANING' && ctx.quoteDecided !== true))
    guardFailed();
}

export function requirePhotos({ ctx }: TransitionGuardInput): void {
  if (ctx.photosComplete !== true) guardFailed();
}

export function requirePaymentConfirmed({ ctx }: TransitionGuardInput): void {
  if (ctx.paymentConfirmed !== true) guardFailed();
}

export function requireManualArrivalFlag({ ctx }: TransitionGuardInput): void {
  if (ctx.manualArrival !== true) forbidden();
}

export function requireNoShowReason({ ctx }: TransitionGuardInput): void {
  if (ctx.cancelReasonCode !== 'CUSTOMER_NO_SHOW') guardFailed();
}

export const transitionRules: readonly TransitionRule[] = [
  {
    from: 'PENDING_DISPATCH',
    to: 'ASSIGNED',
    actors: ['TECHNICIAN', 'ADMIN'],
    guards: [requireOwnership, requireDispatchEligibleTechnician],
  },

  {
    from: 'ASSIGNED',
    to: 'PENDING_DISPATCH',
    actors: ['TECHNICIAN'],
    guards: [requireOwnership, requireReason],
  },

  {
    from: 'ASSIGNED',
    to: 'EN_ROUTE',
    actors: ['TECHNICIAN'],
    guards: [requireOwnership, withinDepartureWindow],
  },

  {
    from: 'EN_ROUTE',
    to: 'ARRIVED',
    actors: ['TECHNICIAN', 'SYSTEM'],
    guards: [requireOwnership],
    actorGuards: { TECHNICIAN: [requireManualArrivalFlag] },
  },

  {
    from: 'ARRIVED',
    to: 'IN_PROGRESS',
    actors: ['TECHNICIAN'],
    guards: [requireOwnership, requireQuoteDecision],
  },

  {
    from: 'IN_PROGRESS',
    to: 'WORK_DONE',
    actors: ['TECHNICIAN'],
    guards: [requireOwnership, requirePhotos],
  },

  {
    from: 'WORK_DONE',
    to: 'COMPLETED',
    actors: ['SYSTEM'],
    guards: [requireOwnership, requirePaymentConfirmed],
  },

  {
    from: 'PENDING_DISPATCH',
    to: 'CANCELLED',
    actors: ['CUSTOMER', 'ADMIN', 'SYSTEM'],
    guards: [requireOwnership, requireCancelReason],
  },

  {
    from: 'ASSIGNED',
    to: 'CANCELLED',
    actors: ['CUSTOMER', 'ADMIN', 'SYSTEM'],
    guards: [requireOwnership, requireCancelReason],
  },

  {
    from: 'EN_ROUTE',
    to: 'CANCELLED',
    actors: ['CUSTOMER', 'ADMIN', 'SYSTEM'],
    guards: [requireOwnership, requireCancelReason],
  },

  {
    from: 'ARRIVED',
    to: 'CANCELLED',
    actors: ['CUSTOMER', 'TECHNICIAN', 'ADMIN', 'SYSTEM'],
    guards: [requireOwnership, requireCancelReason],
    actorGuards: { TECHNICIAN: [requireNoShowReason] },
  },
];

export function assertTransition(
  booking: BookingSnapshot,
  to: BookingStatus,
  actor: TransitionActor,
  ctx: TransitionContext,
  now: Date = new Date(),
): void {
  const rule = transitionRules.find((r) => r.from === booking.status && r.to === to);
  if (!rule)
    throw new AppException(
      'BOOKING_INVALID_TRANSITION',
      'Không thể chuyển sang trạng thái này',
      HttpStatus.BAD_REQUEST,
    );

  if (!rule.actors.includes(actor.kind)) forbidden();

  const input = { booking, to, actor, ctx, now };
  for (const guard of rule.guards) guard(input);
  for (const guard of rule.actorGuards?.[actor.kind] ?? []) guard(input);
}
