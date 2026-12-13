import { ScreenPlaceholder } from '@/components/ScreenPlaceholder';

/** HC-38 · Thanh toán qua payment-sandbox + deep link quay về app. */
export default function PaymentScreen() {
  return (
    <ScreenPlaceholder
      eyebrow="Payment domain"
      title="Thanh toán"
      description="Xử lý hóa đơn, phương thức thanh toán và lịch sử giao dịch."
      ticket="HC-38"
    />
  );
}
