import type { AuthUser, ChatParticipantRole } from '@homecare/shared';
import { router } from 'expo-router';
import { goBackOr } from '@/lib/navigation';

/** Vai trò trong chat theo người đăng nhập (app chỉ có khách và kỹ thuật viên). */
export function chatRoleOf(user: Pick<AuthUser, 'role'> | null): ChatParticipantRole {
  return user?.role === 'TECHNICIAN' ? 'TECHNICIAN' : 'CUSTOMER';
}

/** Mở màn chat của booking, trong bộ tab của đúng vai trò. */
export function openChat(role: ChatParticipantRole, bookingId: string): void {
  if (role === 'TECHNICIAN') {
    router.push({ pathname: '/technician/chat/[bookingId]', params: { bookingId } });
  } else {
    router.push({ pathname: '/customer/chat/[bookingId]', params: { bookingId } });
  }
}

/**
 * Về màn đã mở chat. Phía thợ, chat vẫn là tab ẩn nên điều hướng thẳng về chi tiết công việc;
 * phía khách, chat là màn con nên chỉ cần quay lại, không có đường về thì mở chi tiết lịch.
 */
export function leaveChat(role: ChatParticipantRole, bookingId: string): void {
  if (role === 'TECHNICIAN') {
    router.navigate({ pathname: '/technician/jobs/[bookingId]', params: { bookingId } });
  } else {
    goBackOr({ pathname: '/customer/schedule', params: { bookingId } });
  }
}
