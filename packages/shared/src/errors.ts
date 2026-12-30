/**
 * Stable machine-readable error codes. The API always answers errors as
 * `ApiErrorBody`; clients branch on `code`, never on the (Vietnamese) message.
 */
export const ErrorCode = {
  /** Giờ đo GPS lệch quá xa giờ server: giờ điện thoại sai, hoặc vị trí đã cũ. */
  LOCATION_TIME_INVALID: 'LOCATION_TIME_INVALID',
  BOOKING_INVALID_TRANSITION: 'BOOKING_INVALID_TRANSITION',
  // HC-118, mục 5.8: bảo hành chỉ áp dụng cho ca đã hoàn tất và luôn miễn phí.
  BOOKING_REDO_PARENT_INVALID: 'BOOKING_REDO_PARENT_INVALID',
  BOOKING_REDO_QUOTE_NOT_ALLOWED: 'BOOKING_REDO_QUOTE_NOT_ALLOWED',
  BOOKING_TRANSITION_FORBIDDEN: 'BOOKING_TRANSITION_FORBIDDEN',
  BOOKING_REASON_REQUIRED: 'BOOKING_REASON_REQUIRED',
  BOOKING_GUARD_FAILED: 'BOOKING_GUARD_FAILED',
  BOOKING_VERSION_CONFLICT: 'BOOKING_VERSION_CONFLICT',
  // HC-33: phân biệt giờ hẹn ngoài cửa sổ đặt và port địa chỉ tạm chưa hoạt động.
  BOOKING_TIME_INVALID: 'BOOKING_TIME_INVALID',
  DEPENDENCY_UNAVAILABLE: 'DEPENDENCY_UNAVAILABLE',
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  RATE_LIMITED: 'RATE_LIMITED',
  INTERNAL: 'INTERNAL',

  AUTH_INVALID_CREDENTIALS: 'AUTH_INVALID_CREDENTIALS',
  AUTH_EMAIL_TAKEN: 'AUTH_EMAIL_TAKEN',
  AUTH_ACCOUNT_LOCKED: 'AUTH_ACCOUNT_LOCKED',
  AUTH_REFRESH_INVALID: 'AUTH_REFRESH_INVALID',
  AUTH_REFRESH_REUSED: 'AUTH_REFRESH_REUSED',
  // HC-21: đổi email/SĐT phải qua luồng xác minh của identity, không sửa từ màn hồ sơ.
  PROFILE_EMAIL_IMMUTABLE: 'PROFILE_EMAIL_IMMUTABLE',
  PROFILE_PHONE_TAKEN: 'PROFILE_PHONE_TAKEN',
  // HC-22: liên kết đặt lại đã hết hạn/đã dùng/không tồn tại, hoặc mật khẩu hiện tại sai.
  AUTH_RESET_TOKEN_INVALID: 'AUTH_RESET_TOKEN_INVALID',
  AUTH_CURRENT_PASSWORD_INVALID: 'AUTH_CURRENT_PASSWORD_INVALID',

  CATALOG_SERVICE_NOT_FOUND: 'CATALOG_SERVICE_NOT_FOUND',
  // Báo giá (HC-29): voucher không dùng được / lựa chọn add-on, mức khẩn sai / nhóm dịch vụ chưa có công thức giá.
  VOUCHER_INVALID: 'VOUCHER_INVALID',
  QUOTE_OPTION_INVALID: 'QUOTE_OPTION_INVALID',
  QUOTE_DOMAIN_UNSUPPORTED: 'QUOTE_DOMAIN_UNSUPPORTED',
  IDEMPOTENCY_KEY_REQUIRED: 'IDEMPOTENCY_KEY_REQUIRED',
  IDEMPOTENCY_IN_PROGRESS: 'IDEMPOTENCY_IN_PROGRESS',
  IDEMPOTENCY_KEY_REUSED: 'IDEMPOTENCY_KEY_REUSED',
  TECHNICIAN_PROFILE_MISSING: 'TECHNICIAN_PROFILE_MISSING',
  TECHNICIAN_CHECKLIST_INCOMPLETE: 'TECHNICIAN_CHECKLIST_INCOMPLETE',
  // HC-42: email/SĐT của tài khoản KTV trùng tài khoản khách hoặc tài khoản khác (ACC-6).
  TECHNICIAN_IDENTIFIER_TAKEN: 'TECHNICIAN_IDENTIFIER_TAKEN',
  TECHNICIAN_REPORT_ALREADY_EXISTS: 'TECHNICIAN_REPORT_ALREADY_EXISTS',

  CHAT_READ_ONLY: 'CHAT_READ_ONLY',
  // HC-59: ticket hỗ trợ đã đóng, chỉ xem lại được.
  SUPPORT_TICKET_RESOLVED: 'SUPPORT_TICKET_RESOLVED',
  // HC-23: trạng thái nhắc việc không hợp lệ (DONE là trạng thái cuối) hoặc thiếu mã lịch hẹn.
  PROFILE_REMINDER_STATUS_INVALID: 'PROFILE_REMINDER_STATUS_INVALID',
  PROFILE_REMINDER_BOOKING_REQUIRED: 'PROFILE_REMINDER_BOOKING_REQUIRED',
  // HC-50: KTV chỉ đăng ký/sửa thiết bị khi lịch đang ARRIVED hoặc IN_PROGRESS.
  DEVICE_BOOKING_STATE_INVALID: 'DEVICE_BOOKING_STATE_INVALID',
  // HC-53: trợ lý AI chưa có khóa (503), hoặc model lỗi, quá tải, hết quota (503); app báo "trợ lý đang bận".
  ASSISTANT_NOT_CONFIGURED: 'ASSISTANT_NOT_CONFIGURED',
  ASSISTANT_UNAVAILABLE: 'ASSISTANT_UNAVAILABLE',
  // HC-36: booking chưa đủ điều kiện để mở giao dịch theo ADR-0009.
  PAYMENT_NOT_ALLOWED: 'PAYMENT_NOT_ALLOWED',
  CUSTOMER_DEBT_OVERDUE: 'CUSTOMER_DEBT_OVERDUE',
  REFUND_NOT_ALLOWED: 'REFUND_NOT_ALLOWED',
  REFUND_AMOUNT_EXCEEDED: 'REFUND_AMOUNT_EXCEEDED',
  // Ví: yêu cầu rút đã xong hoặc đang có yêu cầu khác chờ; số tiền rút vượt số dư.
  WITHDRAWAL_NOT_ALLOWED: 'WITHDRAWAL_NOT_ALLOWED',
  WITHDRAWAL_INSUFFICIENT: 'WITHDRAWAL_INSUFFICIENT',
  TECHNICIAN_AVAILABILITY_NONE: 'TECHNICIAN_AVAILABILITY_NONE',
  // HC-57: app xử lý riêng trường hợp chưa có thu nhập và trường hợp bị giữ vì khiếu nại.
  EARNING_NOT_READY: 'EARNING_NOT_READY',
  EARNING_HELD: 'EARNING_HELD',
  // HC-63: khiếu nại ngoài cửa sổ 24 giờ (hoặc 7 ngày bảo hành sửa chữa), lịch chưa hoàn tất,
  // đã có khiếu nại đang mở, ảnh bằng chứng không hợp lệ hoặc chưa tải lên.
  DISPUTE_WINDOW_CLOSED: 'DISPUTE_WINDOW_CLOSED',
  DISPUTE_NOT_ALLOWED: 'DISPUTE_NOT_ALLOWED',
  DISPUTE_ALREADY_OPEN: 'DISPUTE_ALREADY_OPEN',
  DISPUTE_PHOTO_MISSING: 'DISPUTE_PHOTO_MISSING',
  DISPUTE_INVALID_TRANSITION: 'DISPUTE_INVALID_TRANSITION',
  // HC-63: khoản hoàn tiền của khiếu nại đã được giữ chỗ, không đổi quyết định được nữa.
  DISPUTE_REFUND_IN_PROGRESS: 'DISPUTE_REFUND_IN_PROGRESS',
  // Sàn đồ cũ (docs/specs/resale.md mục 5, 6.2, 7): sai bảng trạng thái tin, phiếu đã nộp hoặc hết
  // hạn, máy đã có tin đang đăng, người bán chưa có số điện thoại, ảnh không hợp lệ.
  RESALE_INVALID_TRANSITION: 'RESALE_INVALID_TRANSITION',
  RESALE_REPORT_EXISTS: 'RESALE_REPORT_EXISTS',
  RESALE_REPORT_EXPIRED: 'RESALE_REPORT_EXPIRED',
  RESALE_SERIAL_IN_USE: 'RESALE_SERIAL_IN_USE',
  RESALE_PHONE_REQUIRED: 'RESALE_PHONE_REQUIRED',
  // Mục 6.1: khiếu nại về phiếu kiểm định chưa xử lý xong nên tin tạm treo.
  RESALE_SUSPENDED: 'RESALE_SUSPENDED',
  RESALE_PHOTO_INVALID: 'RESALE_PHOTO_INVALID',
  // Mục 7: tự gọi, nhắn hoặc trả giá vào tin của chính mình.
  RESALE_OWN_LISTING: 'RESALE_OWN_LISTING',
  // Mục 6.9: trả giá ngoài khung, quá số lần, hoặc trả lời đề nghị không còn hiệu lực.
  RESALE_OFFER_TOO_LOW: 'RESALE_OFFER_TOO_LOW',
  RESALE_OFFER_LIMIT: 'RESALE_OFFER_LIMIT',
  RESALE_OFFER_INVALID: 'RESALE_OFFER_INVALID',
  // Mục 6.6: người dùng bị khóa mục đồ cũ.
  RESALE_BLOCKED_USER: 'RESALE_BLOCKED_USER',
  // Cộng đồng: ảnh không hợp lệ hoặc không do người này tải lên; đã báo cáo bài này rồi.
  COMMUNITY_PHOTO_INVALID: 'COMMUNITY_PHOTO_INVALID',
  COMMUNITY_REPORT_EXISTS: 'COMMUNITY_REPORT_EXISTS',
  // Kiểm duyệt: nội dung vi phạm rõ nên không lưu; đã báo cáo bình luận này rồi.
  CONTENT_BLOCKED: 'CONTENT_BLOCKED',
  COMMUNITY_COMMENT_REPORT_EXISTS: 'COMMUNITY_COMMENT_REPORT_EXISTS',
  // Video sai định dạng, quá dài hoặc quá nặng.
  COMMUNITY_VIDEO_INVALID: 'COMMUNITY_VIDEO_INVALID',
  // Chợ (docs/specs/market.md): món đã bán, hết hàng, bị ẩn, hoặc giá vừa đổi.
  ITEM_UNAVAILABLE: 'ITEM_UNAVAILABLE',
  ITEM_PRICE_CHANGED: 'ITEM_PRICE_CHANGED',
  ITEM_IS_YOURS: 'ITEM_IS_YOURS',
  ITEM_NOT_AFFILIATE: 'ITEM_NOT_AFFILIATE',
  // Gian hàng: đã có shop hoặc hồ sơ chờ, hồ sơ đã quyết, shop đang bị treo, ảnh không hợp lệ.
  SHOP_EXISTS: 'SHOP_EXISTS',
  SHOP_APPLICATION_DECIDED: 'SHOP_APPLICATION_DECIDED',
  SHOP_SUSPENDED: 'SHOP_SUSPENDED',
  SHOP_REQUIRED: 'SHOP_REQUIRED',
  SHOP_PHOTO_INVALID: 'SHOP_PHOTO_INVALID',
  // Người bán còn nợ phí trả hàng nên chưa đăng thêm món được.
  SELLER_IN_DEBT: 'SELLER_IN_DEBT',
  // Chưa đủ người theo dõi để giới thiệu món và nhận hoa hồng.
  CREATOR_REQUIRED: 'CREATOR_REQUIRED',
  // Mạng xã hội: Trưng bày đầy, chưa theo dõi nên chưa nhắn được.
  SHOWCASE_FULL: 'SHOWCASE_FULL',
  SOCIAL_NOT_FRIENDS: 'SOCIAL_NOT_FRIENDS',
  // Lời mời nhắn tin: đã gửi đủ số tin cho phép; hoặc người nhận chưa chấp nhận nên chưa trả lời được.
  SOCIAL_REQUEST_LIMIT: 'SOCIAL_REQUEST_LIMIT',
  SOCIAL_REQUEST_PENDING: 'SOCIAL_REQUEST_PENDING',
  SOCIAL_PHOTO_INVALID: 'SOCIAL_PHOTO_INVALID',
  // Mã hóa đầu cuối: khóa vừa đổi nên phải mã hóa lại; hoặc cả hai đã có khóa mà tin còn là chữ thường.
  DIRECT_KEY_CHANGED: 'DIRECT_KEY_CHANGED',
  DIRECT_ENCRYPTION_REQUIRED: 'DIRECT_ENCRYPTION_REQUIRED',
  // Đơn đăng ký KTV đã được duyệt hoặc từ chối trước đó.
  TECHNICIAN_APPLICATION_DECIDED: 'TECHNICIAN_APPLICATION_DECIDED',
  ORDER_INVALID_TRANSITION: 'ORDER_INVALID_TRANSITION',
  ORDER_LIMIT: 'ORDER_LIMIT',
  ORDER_HELD: 'ORDER_HELD',
  ORDER_REVIEW_EXISTS: 'ORDER_REVIEW_EXISTS',
  RETURN_INVALID_TRANSITION: 'RETURN_INVALID_TRANSITION',
  RETURN_WINDOW_CLOSED: 'RETURN_WINDOW_CLOSED',
  RETURN_ALREADY_OPEN: 'RETURN_ALREADY_OPEN',
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export interface ApiErrorBody {
  statusCode: number;
  code: ErrorCode;
  message: string;
  /** Field-level validation issues, when code = VALIDATION_FAILED */
  details?: Array<{ path: string; message: string }>;
  /** Correlates with the server log line (x-request-id) */
  requestId?: string;
}
