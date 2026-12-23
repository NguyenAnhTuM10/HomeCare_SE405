/**
 * Layer domain HC-126/HC-128: kết quả một lượt trả tiền do cổng báo, không phụ thuộc giao thức của cổng nào.
 * Provider dịch IPN, trang quay về và QueryDR sang kiểu này; service và policy chỉ làm việc với kiểu này.
 */

/**
 * - paid: cổng xác nhận đã thu. - cancelled: khách hủy. - declined: bị từ chối hoặc lỗi khác.
 * - review: có thể đã trừ tiền nhưng cổng chưa chắc chắn, admin phải kiểm tra.
 */
export type GatewayOutcome = 'paid' | 'cancelled' | 'declined' | 'review';

export interface GatewayResult {
  txnRef: string;
  providerTxnNo: string;
  // VND do cổng báo, có thể lẻ hoặc khác số đã lưu: giữ nguyên để ghi sai lệch, không dùng để ghi sổ.
  amount: number;
  outcome: GatewayOutcome;
  // Mã gốc của cổng, chỉ để ghi audit.
  responseCode: string;
}
