/**
 * Layer domain HC-125: chốt chung khi người dùng mở lại một phiên qua cổng còn hạn.
 * PaymentService (lịch và nợ) và TopUpService (nạp trả nợ của KTV) gọi trước khi dựng lại URL.
 */
import { AppException } from '../../../common/http/app.exception';

// Phiên do cổng khác mở (vừa đổi VNPAY_PROVIDER) không dựng lại URL được: IPN được tra theo provider đã lưu
// nên sẽ không bao giờ khớp (ADR-0003). Cũng không mở phiên thứ hai để khách không bị thu hai lần; phiên cũ
// tự hết hạn sau tối đa 15 phút (ADR-0009).
export function assertSameGateway(session: { provider: string }, provider: { name: string }): void {
  if (session.provider !== provider.name) {
    throw AppException.conflict(
      'PAYMENT_NOT_ALLOWED',
      'Phiên thanh toán trước được mở qua cổng khác. Vui lòng chờ phiên đó hết hạn (tối đa 15 phút) rồi thử lại',
    );
  }
}
