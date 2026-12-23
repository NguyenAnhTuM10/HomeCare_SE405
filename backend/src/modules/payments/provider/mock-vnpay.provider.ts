/**
 * Layer provider HC-36: tích hợp sandbox VNPay 2.1 theo ADR-0003.
 * PaymentService và PaymentIpnService gọi qua PaymentProvider; chữ ký dùng helper shared.
 * HC-125/HC-127: toàn bộ giao thức chung với cổng chính thức nằm ở VnpayGatewayProvider; file này chỉ đặt tên cổng.
 */
import { Injectable } from '@nestjs/common';
import { VnpayGatewayProvider } from './vnpay-gateway.provider';

@Injectable()
export class MockVnpayProvider extends VnpayGatewayProvider {
  readonly name = 'mock-vnpay';
}
