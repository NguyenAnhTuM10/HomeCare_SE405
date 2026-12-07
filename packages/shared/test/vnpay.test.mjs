/** Kiểm thử shared kernel của HC-19 và HC-36 qua API công khai của gói.
 * Vector cố định bắt lỗi thứ tự, mã hóa form và thuật toán ký VNPay 2.1. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import shared from '../dist/index.js';

const { buildVnpQuery, signVnpParams, verifyVnpSignature } = shared;
const secret = 'unit-test-vector';
const params = {
  vnp_TxnRef: 'HC-19',
  vnp_OrderInfo: 'Dich vu A+B & C ~!*',
  vnp_SecureHashType: 'SHA256',
  vnp_SecureHash: 'ignored',
  vnp_Amount: '12500000',
  unrelated: 'ignored',
};
const hash =
  '2ec67a1a4ed866db7eb72c83c0336268b19ef7970fbbe2d6ece24a9ff0eeb30eb0412f37163cb603e2a7be5824b67c2e7ef1af7865c87194f9c30ab967f6c872';

// Khoảng trắng, dấu cộng, dấu câu và Unicode phải dùng đúng mã hóa biểu mẫu VNPay.
test('ký đúng vector HMAC-SHA512 cố định', () => {
  assert.equal(
    buildVnpQuery(params),
    'vnp_Amount=12500000&vnp_OrderInfo=Dich+vu+A%2BB+%26+C+%7E%21*&vnp_TxnRef=HC-19',
  );
  assert.equal(signVnpParams(params, secret), hash);
  assert.equal(
    buildVnpQuery({ vnp_OrderInfo: 'Dịch vụ' }),
    'vnp_OrderInfo=D%E1%BB%8Bch+v%E1%BB%A5',
  );
});

// Digest hex hợp lệ có thể viết hoa, dữ liệu hoặc khóa khác phải bị từ chối.
test('kiểm tra chữ ký và phát hiện số tiền bị sửa', () => {
  const signed = { ...params, vnp_SecureHash: hash.toUpperCase() };
  assert.equal(verifyVnpSignature(signed, secret), true);
  assert.equal(verifyVnpSignature({ ...signed, vnp_Amount: '22500000' }, secret), false);
  assert.equal(verifyVnpSignature(signed, 'wrong-test-key'), false);
});

// Buffer.from bỏ qua một số ký tự lỗi nên phải kiểm tra toàn bộ chuỗi hex trước khi so sánh.
test('từ chối chữ ký thiếu, dư hoặc không phải hex', () => {
  for (const vnp_SecureHash of [undefined, hash.slice(2), `${hash}z`, `z${hash.slice(1)}`]) {
    assert.equal(verifyVnpSignature({ ...params, vnp_SecureHash }, secret), false);
  }
});
