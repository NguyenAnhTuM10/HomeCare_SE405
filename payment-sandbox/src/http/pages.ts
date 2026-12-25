/** Lớp hiển thị HC-19 dựng form ATM, OTP và các bước trả kết quả theo ADR-0003.
 * Router truyền phiên đã ký vào đây. Nhánh HC-80 dùng chuỗi VietQR và bộ dựng SVG. */
import { VNP_RESPONSE_MESSAGE } from '@homecare/shared';
import {
  DECLINED_CARD_NUMBER,
  MAX_OTP_ATTEMPTS,
  TEST_CARD,
  TEST_OTP,
  type PaymentMethod,
} from '../domain/checkout';
import { IPN_SCENARIO_LABEL } from '../domain/scenario';
import { buildVietQrPayload, VIETQR_DEMO_ACCOUNT } from '../domain/vietqr';
import { escapeHtml, layout } from './layout';
import { renderQrSvg } from './qr-svg';
import type { CheckoutSession } from './session-store';

const formatVnd = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });

export function checkoutPath(id: string): string {
  return `/checkout/${id}`;
}

function scenarios(): string {
  const options = Object.entries(IPN_SCENARIO_LABEL).map(
    ([value, label]) => `<option value="${value}">${label}</option>`,
  );
  // Người trả tiền bình thường không cần thấy phần này; nhóm mở ra khi muốn thử lỗi.
  return `<label>Kịch bản gửi kết quả<select name="scenario">${options.join('')}</select></label>`;
}

function cancelButton(action = 'cancel'): string {
  return `<button class="plain" name="action" value="${action}" formnovalidate>Hủy giao dịch</button>`;
}

// Chỉ thẻ mẫu có trong HTML. Biểu mẫu POST về sandbox của ADR-0003 và không đi qua HomeCare.
function cardForm(path: string): string {
  return `<form method="post" action="${path}" autocomplete="off">
    <p class="notice">Thẻ thành công <strong>${TEST_CARD.number}</strong><br>
      Thẻ bị từ chối <strong>${DECLINED_CARD_NUMBER}</strong><br>
      Chủ thẻ <strong>${TEST_CARD.holder}</strong> · Phát hành <strong>${TEST_CARD.issueDate}</strong></p>
    <div class="fields">
      <label>Số thẻ<input name="cardNumber" inputmode="numeric" pattern="[0-9]{19}" maxlength="19" required></label>
      <label>Tên chủ thẻ<input name="holder" maxlength="60" required></label>
      <label>Ngày phát hành<input name="issueDate" placeholder="MM/YY" pattern="[0-9]{2}/[0-9]{2}" maxlength="5" required></label>
    </div>
    <div class="actions"><button name="action" value="card">Tiếp tục</button>${cancelButton()}</div>
  </form>`;
}

function qrForm(path: string, session: CheckoutSession): string {
  const { amountVnd, txnRef } = session.payment;
  const qr = renderQrSvg(buildVietQrPayload(amountVnd, txnRef));
  return `<p class="center muted">Mở app ngân hàng, quét mã để trả đúng số tiền trên.</p>
    ${qr}
    <p class="center">Tài khoản thử <strong>${VIETQR_DEMO_ACCOUNT.accountNumber}</strong></p>
    <form method="post" action="${path}">
      <div class="actions">
        <button name="action" value="qr-paid">Tôi đã chuyển khoản</button>
        ${cancelButton('cancel-qr')}
      </div>
      <details><summary>Tùy chọn kiểm thử</summary>
        ${scenarios()}
        <div class="actions"><button class="secondary" name="action" value="qr-short">Chuyển thiếu tiền</button></div>
      </details>
    </form>`;
}

function methodPage(path: string, session: CheckoutSession, method: PaymentMethod): string {
  // Hai tab là hai trang cùng phiên, hoạt động với bàn phím và cả khi không có JavaScript.
  const tabs = `<nav aria-label="Phương thức thanh toán">
    <a href="${path}" ${method === 'card' ? 'aria-current="page"' : ''}>Thẻ ATM nội địa</a>
    <a href="${path}?method=qr" ${method === 'qr' ? 'aria-current="page"' : ''}>Quét mã VietQR</a>
  </nav>`;
  return tabs + (method === 'qr' ? qrForm(path, session) : cardForm(path));
}

function otpForm(path: string, maskedCard: string, attempts: number): string {
  const error = attempts
    ? `<p class="error" role="alert">OTP sai. Còn ${MAX_OTP_ATTEMPTS - attempts} lần thử.</p>`
    : '';
  return `<h2>Xác thực 3-D Secure</h2>
    <p>Thẻ ${maskedCard} · OTP thử nghiệm <strong>${TEST_OTP}</strong></p>
    ${error}
    <form method="post" action="${path}" autocomplete="off">
      <label>Mã OTP<input name="otp" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required></label>
      <div class="actions"><button name="action" value="otp">Xác thực</button>${cancelButton()}</div>
    </form>`;
}

export function checkoutPage(session: CheckoutSession, method: PaymentMethod): string {
  const path = checkoutPath(session.id);
  const { payment, step } = session;
  const details = `<p class="amount"><span>Số tiền cần trả</span><strong>${formatVnd.format(payment.amountVnd)}</strong></p>
    <dl>
    <dt>Nội dung</dt><dd>${escapeHtml(payment.orderInfo)}</dd>
    <dt>Mã giao dịch</dt><dd>${escapeHtml(payment.txnRef)}</dd>
  </dl>`;

  let content: string;
  switch (step.kind) {
    case 'method':
      content = methodPage(path, session, method);
      break;
    case 'otp':
      content = otpForm(path, step.maskedCard, step.wrongAttempts);
      break;
    case 'result':
      content = `<h2>${VNP_RESPONSE_MESSAGE[step.outcome.responseCode]}</h2>
        <p class="muted">Bấm nút dưới để HomeCare nhận kết quả.</p>
        <form method="post" action="${path}">
          <div class="actions">
            <button name="action" value="finish">Hoàn tất và về HomeCare</button>${cancelButton()}
          </div>
          <details><summary>Tùy chọn kiểm thử</summary>${scenarios()}</details>
        </form>`;
      break;
  }
  return layout('Thanh toán đơn hàng', details + content);
}
