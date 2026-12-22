/**
 * Layer provider HC-125: cổng VNPay chính thức (sandbox của VNPay) dùng cho thanh toán thẻ, theo ADR-0003.
 * PaymentsModule chọn lớp này khi VNPAY_PROVIDER=vnpay; PaymentService, TopUpService, PaymentIpnService và
 * RefundService gọi qua token PAYMENT_PROVIDER.
 */
import { isIP, isIPv4 } from 'node:net';
import { Injectable, Logger } from '@nestjs/common';
import { GatewayRefundRejectedError, type GatewayRefund } from './payment-provider';
import { VnpayGatewayProvider } from './vnpay-gateway.provider';

const MAX_ORDER_INFO_LENGTH = 255;
const MIN_IP_LENGTH = 7;
const MAX_IP_LENGTH = 45;
const FALLBACK_IP = '127.0.0.1';

@Injectable()
export class VnpayProvider extends VnpayGatewayProvider {
  readonly name = 'vnpay';
  private readonly logger = new Logger(VnpayProvider.name);

  // Đặc tả VNPay 2.1.0: vnp_OrderInfo là tiếng Việt không dấu, không ký tự đặc biệt, tối đa 255 ký tự.
  // đ/Đ không tách được dấu bằng NFD nên đổi riêng.
  protected override formatOrderInfo(orderInfo: string): string {
    return orderInfo
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .replace(/\s+/g, ' ')
      .replace(/[^A-Za-z0-9 .,-]/g, '')
      .replace(/ {2,}/g, ' ')
      .trim()
      .slice(0, MAX_ORDER_INFO_LENGTH);
  }

  // Đặc tả VNPay 2.1.0: vnp_IpAddr dài 7–45 ký tự. Node trả IPv4 dạng `::ffff:a.b.c.d` trên socket IPv6,
  // còn `::1` (máy dev) quá ngắn nên thay bằng loopback IPv4.
  protected override formatClientIp(ipAddr: string): string {
    const mapped = /^::ffff:(.+)$/i.exec(ipAddr)?.[1];
    const ip = mapped && isIPv4(mapped) ? mapped : ipAddr;
    return isIP(ip) && ip.length >= MIN_IP_LENGTH && ip.length <= MAX_IP_LENGTH ? ip : FALLBACK_IP;
  }

  // TẠM THỜI, HC-127 sẽ thay bằng lời gọi API hoàn tiền đúng đặc tả. Chưa gọi mạng nên chắc chắn không có
  // tiền nào được hoàn: báo từ chối dứt khoát để RefundService đóng khoản ở FAILED, trả lại hạn mức (HC-62).
  refund(refund: GatewayRefund): Promise<string> {
    this.logger.warn({ refundId: refund.refundId }, 'Chưa hỗ trợ hoàn tiền qua cổng VNPay');
    return Promise.reject(new GatewayRefundRejectedError());
  }
}
