import type { OutgoingMail } from '../../infra/mail';

/** The copy of a message; the caller adds the recipient (`to`). */
type MailCopy = Omit<OutgoingMail, 'to'>;

/**
 * HC-22 — the words of the identity emails. Kept here (not in the shared kernel) because this
 * module owns them; `MailService` only knows how to deliver a message.
 */

export interface ResetLinkMailInput {
  fullName: string;
  /** Absolute link the user opens; carries the one-time token in the query string. */
  resetUrl: string;
  expiresInMinutes: number;
}

export function resetLinkMail(mail: ResetLinkMailInput): MailCopy {
  return {
    subject: 'Đặt lại mật khẩu HomeCare',
    text: [
      `Xin chào ${mail.fullName},`,
      '',
      'Bạn (hoặc ai đó) vừa yêu cầu đặt lại mật khẩu cho tài khoản HomeCare của bạn.',
      `Mở liên kết sau để chọn mật khẩu mới (chỉ dùng được một lần, hết hạn sau ${mail.expiresInMinutes} phút):`,
      mail.resetUrl,
      '',
      'Nếu không phải bạn, hãy bỏ qua email này — mật khẩu hiện tại vẫn giữ nguyên.',
    ].join('\n'),
  };
}

/** Sent once, right after self-registration succeeds. */
export function welcomeMail(user: { email: string; fullName: string }): MailCopy {
  return {
    subject: 'Chào mừng bạn đến với HomeCare',
    text: [
      `Xin chào ${user.fullName},`,
      '',
      `Tài khoản HomeCare của bạn đã được tạo với email ${user.email}.`,
      'Từ giờ bạn có thể đặt dịch vụ dọn dẹp, sửa chữa và bảo trì thiết bị ngay trong ứng dụng.',
      '',
      'Nếu không phải bạn đăng ký, hãy bỏ qua email này và liên hệ hỗ trợ để xoá tài khoản.',
    ].join('\n'),
  };
}

/** Sent after a signed-in user changes their own password; every other device is signed out. */
export function passwordChangedMail(user: { email: string; fullName: string }): MailCopy {
  return {
    subject: 'Mật khẩu HomeCare của bạn vừa được thay đổi',
    text: [
      `Xin chào ${user.fullName},`,
      '',
      `Mật khẩu của tài khoản HomeCare (${user.email}) vừa được thay đổi.`,
      'Mọi thiết bị khác đã được đăng xuất để bảo vệ tài khoản của bạn.',
      '',
      'Nếu không phải bạn, hãy đặt lại mật khẩu ngay và liên hệ hỗ trợ.',
    ].join('\n'),
  };
}
