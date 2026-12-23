/** Lớp HTTP của HC-19 và HC-80 điều phối phiên, biểu mẫu thẻ/QR và lần gửi kết quả.
 * Điểm vào tạo server. Router gọi domain thuần, HTML và IPN theo ADR-0003. */
import {
  formatVnpDate,
  isMobilePaymentReturnUrl,
  VNP_RESPONSE_CODE,
  VNP_RESPONSE_MESSAGE,
  VNPAY_TRANSACTION_PATH,
} from '@homecare/shared';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { SandboxConfig } from '../config';
import {
  matchesPaymentRequest,
  paymentOutcome,
  submitCard,
  submitOtp,
  type PaymentMethod,
  type PaymentOutcome,
} from '../domain/checkout';
import { isIpnScenario, type IpnScenario } from '../domain/scenario';
import { buildSignedCallback, callbackUrl, sendIpn, type SandboxLog } from '../ipn/sender';
import { escapeHtml, layout } from './layout';
import { checkoutPage, checkoutPath } from './pages';
import { readForm, readPaymentRequest } from './request';
import { SessionStore, type CheckoutSession } from './session-store';
import { transactionHandler } from './transaction-api';
import { TransactionStore } from './transaction-store';

const PAYMENT_PATH = '/paymentv2/vpcpay.html';
const CHECKOUT_PATH = /^\/checkout\/([a-f0-9-]{36})$/;
const TXN_NUMBERS_PER_MILLISECOND = 100;

function html(response: ServerResponse, status: number, body: string): void {
  response.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' }).end(body);
}

function redirect(response: ServerResponse, url: URL | string, status = 302): void {
  response.writeHead(status, { Location: String(url) }).end();
}

export function createSandboxServer(
  config: SandboxConfig,
  log: SandboxLog,
  // Cho phép đặt giờ kiểm tra hạn mở mà không đổi thời gian lưu phiên.
  now: () => Date = () => new Date(),
) {
  const sessions = new SessionStore();
  const transactions = new TransactionStore(config.refundDirectory ?? '.sandbox-refunds');
  let lastTransactionNo = 0;
  // Mã giao dịch VNPay tối đa 15 chữ số, dùng chung cho khoản thu và khoản hoàn.
  const nextTransactionNo = () => {
    lastTransactionNo = Math.max(Date.now() * TXN_NUMBERS_PER_MILLISECOND, lastTransactionNo + 1);
    return String(lastTransactionNo);
  };
  const handleTransaction = transactionHandler(config, transactions, sessions, nextTransactionNo);

  function finish(
    session: CheckoutSession,
    outcome: PaymentOutcome,
    scenario: IpnScenario,
  ): Promise<URL> {
    // Một phiên chỉ chốt một kết quả. Hai POST đồng thời dùng chung lần gửi đã bắt đầu.
    if (!session.completion) {
      // HC-128: lưu kết quả TRƯỚC khi gửi IPN để querydr đúng kể cả khi IPN mất hay tiến trình tắt giữa chừng.
      const { callback: params } = transactions.finalize(
        session.payment.createDate,
        buildSignedCallback(
          session.payment,
          outcome,
          nextTransactionNo(),
          new Date(),
          config.hashSecret,
        ),
      );
      // ADR-0009: trình duyệt nhận tham số để hiển thị, chỉ IPN hợp lệ mới cập nhật HomeCare.
      session.completion = sendIpn(config, params, scenario, log).then(() =>
        callbackUrl(session.payment.returnUrl, params),
      );
    }
    return session.completion;
  }

  async function returnToMerchant(
    response: ServerResponse,
    // Nhận đích riêng để kết quả trên đĩa cũng quay về được khi phiên đã mất.
    returnUrl: URL,
    completion: Promise<URL> | URL,
  ): Promise<void> {
    const url = await completion;
    if (!isMobilePaymentReturnUrl(returnUrl)) return redirect(response, url);
    // HC-38: thao tác chạm mở app trên Chrome Custom Tab và Safari, không chuyển dữ liệu IPN.
    return html(
      response,
      200,
      layout(
        'Quay lại HomeCare',
        `<p>Mở ứng dụng để kiểm tra trạng thái thanh toán.</p><p><a href="${escapeHtml(returnUrl.href)}">Quay lại HomeCare</a></p>`,
      ),
    );
  }

  async function handlePost(
    request: IncomingMessage,
    response: ServerResponse,
    session: CheckoutSession,
  ): Promise<void> {
    const form = await readForm(request);
    const scenario = form?.get('scenario') ?? 'normal';
    if (!form || !isIpnScenario(scenario)) {
      return html(response, 400, layout('Biểu mẫu không hợp lệ', ''));
    }
    // Một request đọc form chậm có thể đi qua mốc hết hạn của phiên trong bộ nhớ.
    if (sessions.get(session.id) !== session) {
      return html(response, 404, layout('Không tìm thấy phiên thanh toán', ''));
    }
    if (session.completion) {
      return returnToMerchant(response, session.payment.returnUrl, session.completion);
    }

    const step = session.step;
    const action = form.get('action');
    const nextPage = checkoutPath(session.id);

    // Các nút gửi tên thao tác. Số tiền, kênh và kết quả IPN luôn được quyết định ở server.
    switch (action) {
      case 'cancel':
      case 'cancel-qr': {
        const method = action === 'cancel-qr' && step.kind === 'method' ? 'qr' : 'card';
        return returnToMerchant(
          response,
          session.payment.returnUrl,
          finish(session, paymentOutcome(method, VNP_RESPONSE_CODE.CANCELLED), scenario),
        );
      }
      case 'card':
        if (step.kind !== 'method') break;
        session.step = submitCard(
          form.get('cardNumber') ?? '',
          form.get('holder') ?? '',
          form.get('issueDate') ?? '',
        );
        return redirect(response, nextPage, 303);
      case 'otp':
        if (step.kind !== 'otp') break;
        session.step = submitOtp(step, form.get('otp') ?? '');
        return redirect(response, nextPage, 303);
      case 'finish':
        if (step.kind !== 'result') break;
        return returnToMerchant(
          response,
          session.payment.returnUrl,
          finish(session, step.outcome, scenario),
        );
      case 'qr-paid':
      case 'qr-short': {
        if (step.kind !== 'method') break;
        // HC-80 dùng chung pipeline IPN. Chuyển thiếu giữ nguyên số tiền phải thu và trả mã 51.
        const code = action === 'qr-paid' ? VNP_RESPONSE_CODE.SUCCESS : VNP_RESPONSE_CODE.DECLINED;
        return returnToMerchant(
          response,
          session.payment.returnUrl,
          finish(session, paymentOutcome('qr', code), scenario),
        );
      }
    }
    html(
      response,
      409,
      layout(
        'Thao tác không hợp lệ ở bước này',
        `<p><a href="${nextPage}">Về phiên thanh toán</a></p>`,
      ),
    );
  }

  async function route(request: IncomingMessage, response: ServerResponse): Promise<void> {
    // Trang chứa thông tin thử nghiệm có vòng đời ngắn và không phát tán URL qua Referer.
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
    );
    const url = new URL(request.url ?? '/', 'http://localhost');

    if (url.pathname === VNPAY_TRANSACTION_PATH) {
      if (request.method !== 'POST') {
        response.writeHead(405, { Allow: 'POST' }).end();
        return;
      }
      return handleTransaction(request, response);
    }

    if (request.method === 'GET' && url.pathname === '/') {
      return html(
        response,
        200,
        layout(
          'Cổng thanh toán thử HomeCare',
          '<p>Mở đường dẫn thanh toán do HomeCare tạo để bắt đầu.</p>',
        ),
      );
    }
    if (request.method === 'GET' && url.pathname === PAYMENT_PATH) {
      const payment = readPaymentRequest(url.searchParams, config);
      const invalidPayment = () =>
        html(response, 400, layout(VNP_RESPONSE_MESSAGE[VNP_RESPONSE_CODE.INVALID_SIGNATURE], ''));
      if (!payment) return invalidPayment();

      // S1: phiên đã mở được ưu tiên vì khách có thể vẫn đang thao tác sau hạn mở.
      if (!sessions.findByTxnRef(payment.txnRef)) {
        const stored = transactions.find(payment.tmnCode, payment.txnRef);
        if (stored) {
          // S2: dùng lại đúng kết quả đã chốt, với đích từ URL vừa xác minh và không gửi lại IPN.
          if (
            !matchesPaymentRequest(payment, {
              vnpAmount: stored.callback.vnp_Amount ?? '',
              orderInfo: stored.callback.vnp_OrderInfo ?? '',
              createDate: stored.createDate,
            })
          ) {
            return invalidPayment();
          }
          return returnToMerchant(
            response,
            payment.returnUrl,
            callbackUrl(payment.returnUrl, stored.callback),
          );
        }
        // S3: chỉ xét hạn khi thực sự cần mở phiên mới, kể cả đúng giây hết hạn.
        if (payment.expireDate !== undefined && formatVnpDate(now()) >= payment.expireDate) {
          return html(response, 400, layout(VNP_RESPONSE_MESSAGE[VNP_RESPONSE_CODE.TIMEOUT], ''));
        }
      }

      const session = sessions.open(payment);
      if (!session) return invalidPayment();
      if (session.completion) {
        return returnToMerchant(response, session.payment.returnUrl, session.completion);
      }
      return html(response, 200, checkoutPage(session, 'card'));
    }

    const id = CHECKOUT_PATH.exec(url.pathname)?.[1];
    const session = id ? sessions.get(id) : undefined;
    if (!session) return html(response, 404, layout('Không tìm thấy phiên thanh toán', ''));
    if (request.method === 'POST') return handlePost(request, response, session);
    if (request.method !== 'GET') {
      response.setHeader('Allow', 'GET, POST');
      return html(response, 405, layout('Phương thức HTTP không được hỗ trợ', ''));
    }
    if (session.completion) {
      return returnToMerchant(response, session.payment.returnUrl, session.completion);
    }
    const method: PaymentMethod = url.searchParams.get('method') === 'qr' ? 'qr' : 'card';
    html(response, 200, checkoutPage(session, method));
  }

  return createServer((request, response) => {
    void route(request, response).catch(() => {
      log('Không thể xử lý yêu cầu thanh toán');
      if (response.headersSent) response.destroy();
      else html(response, 500, layout('Không thể xử lý yêu cầu thanh toán', ''));
    });
  });
}
