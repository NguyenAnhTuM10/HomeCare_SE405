import type { AssistantBookingDraft, BookingDetail } from '@homecare/shared';
import { useCallback, useRef, useState } from 'react';
import { ApiError } from '@/lib/api-client';
import { isBookableTime } from '../customer/booking/booking-draft';
import { checkAvailability, confirmDraft } from './assistant-api';
import {
  confirmFailureKind,
  draftConfirmation,
  draftMinutesLeft,
  sameInstant,
  type DraftConfirmation,
} from './assistant-state';

export type AvailabilityState = 'checking' | 'available' | 'unavailable' | 'error';

/** Trạng thái của một thẻ lịch nháp, giữ theo `draft.id` ở màn (FlatList có thể gỡ thẻ khi cuộn xa). */
export interface DraftView {
  /** Giờ khách tự chọn; không có là giữ giờ trợ lý đề xuất */
  start?: string;
  /** Kết quả kiểm tra còn kỹ thuật viên cho `start` */
  availability?: { state: AvailabilityState; message?: string };
  pending: boolean;
  receipt?: BookingDetail;
  error?: string;
  /** `POST /bookings` từ chối vì khách còn nợ (HC-106) */
  debt: boolean;
  /** Lần gửi chưa rõ kết quả: chỉ cho gửi lại đúng body và khóa này */
  retry?: DraftConfirmation;
}

const EMPTY_VIEW: DraftView = { pending: false, debt: false };

function messageOf(failure: unknown) {
  return failure instanceof ApiError ? failure.message : 'Có lỗi xảy ra. Vui lòng thử lại.';
}

function failureInfo(failure: unknown) {
  return failure instanceof ApiError ? { status: failure.status, code: failure.code } : undefined;
}

/**
 * Đổi giờ và xác nhận lịch nháp trên thẻ BOOKING_DRAFT. Lịch chỉ được tạo ở đây, khi khách bấm nút,
 * qua `POST /bookings` (assistant.md mục 3); server kiểm lại giá, giờ, địa chỉ và công nợ.
 */
export function useDraftActions() {
  const [views, setViews] = useState<Record<string, DraftView>>({});
  // Bản sao đồng bộ của `views`, vì hai lần chạm liền nhau xảy ra trước khi state kịp render lại.
  const viewsRef = useRef(views);
  const inFlight = useRef(new Set<string>());

  const update = useCallback((id: string, patch: (view: DraftView) => Partial<DraftView>) => {
    const current = viewsRef.current[id] ?? EMPTY_VIEW;
    const next = { ...viewsRef.current, [id]: { ...current, ...patch(current) } };
    viewsRef.current = next;
    setViews(next);
  }, []);

  const viewOf = useCallback((id: string) => views[id] ?? EMPTY_VIEW, [views]);

  async function selectTime(draft: AssistantBookingDraft, start: string) {
    const view = viewsRef.current[draft.id] ?? EMPTY_VIEW;
    if (inFlight.current.has(draft.id) || view.receipt || view.retry) return;
    // Chọn lại đúng giờ trợ lý đề xuất: trợ lý đã kiểm còn kỹ thuật viên khi tạo nháp.
    if (sameInstant(start, draft.request.scheduledStart)) {
      update(draft.id, () => ({ start: undefined, availability: undefined, error: undefined }));
      return;
    }
    update(draft.id, () => ({
      start,
      availability: { state: 'checking' },
      error: undefined,
      debt: false,
    }));
    try {
      const result = await checkAvailability({
        serviceId: draft.request.serviceId,
        // Như màn đặt lịch (bookingArea): khu vực là quận/huyện; `area` của API tối đa 120 ký tự nên không
        // gửi cả dòng địa chỉ như trợ lý làm ở server.
        area: draft.address.district,
        scheduledStart: start,
      });
      // Khách đã chọn giờ khác trong lúc chờ thì bỏ kết quả cũ.
      update(draft.id, (current) =>
        current.start === start
          ? { availability: { state: result.available ? 'available' : 'unavailable' } }
          : {},
      );
    } catch (failure) {
      update(draft.id, (current) =>
        current.start === start
          ? { availability: { state: 'error', message: messageOf(failure) } }
          : {},
      );
    }
  }

  async function confirm(draft: AssistantBookingDraft) {
    const view = viewsRef.current[draft.id] ?? EMPTY_VIEW;
    if (inFlight.current.has(draft.id) || view.receipt) return;
    const now = Date.now();
    const attempt = view.retry ?? draftConfirmation(draft, view.start);
    // Lần gửi lại chưa rõ kết quả bỏ qua các kiểm tra phía app: server có thể đã tạo lịch rồi.
    if (!view.retry) {
      if (draftMinutesLeft(draft, now) === 0) {
        update(draft.id, () => ({
          error: 'Lịch nháp đã hết hạn. Nhắn trợ lý để chuẩn bị lịch mới.',
        }));
        return;
      }
      if (!isBookableTime(attempt.body.scheduledStart, now)) {
        update(draft.id, () => ({
          error: 'Khung giờ phải cách hiện tại ít nhất 2 giờ và trong 30 ngày. Vui lòng đổi giờ.',
        }));
        return;
      }
      if (view.start && view.availability?.state !== 'available') return;
    }

    inFlight.current.add(draft.id);
    update(draft.id, () => ({ pending: true, error: undefined, debt: false }));
    try {
      const receipt = await confirmDraft(attempt.body, attempt.key);
      update(draft.id, () => ({ pending: false, receipt, retry: undefined }));
    } catch (failure) {
      const info = failureInfo(failure);
      const uncertain = confirmFailureKind(info) === 'uncertain';
      update(draft.id, () => ({
        pending: false,
        error: messageOf(failure),
        retry: uncertain ? attempt : undefined,
        debt: info?.code === 'CUSTOMER_DEBT_OVERDUE',
      }));
    } finally {
      inFlight.current.delete(draft.id);
    }
  }

  /** Hội thoại mới: thẻ của hội thoại cũ không còn hiện nên bỏ trạng thái của chúng. */
  const reset = useCallback(() => {
    viewsRef.current = {};
    setViews({});
  }, []);

  // Đang gửi xác nhận thì không cho mở hội thoại mới, kẻo lịch vừa tạo không còn thẻ để hiện kết quả.
  const confirming = Object.values(views).some((view) => view.pending);

  return { viewOf, selectTime, confirm, reset, confirming };
}
