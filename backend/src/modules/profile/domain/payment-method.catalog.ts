import type { PaymentMethodView } from '@homecare/shared';

/**
 * HC-21: phương thức thanh toán là danh mục do server định nghĩa (tên, nhà cung cấp, phí) — client chỉ đọc.
 * Bản mock cũ gắn sẵn thẻ Visa/MoMo của một tài khoản mẫu cho mọi người dùng; ở đây các giá trị mặc định
 * được dựng theo chính người gọi nên tài khoản mới không bao giờ thấy dữ liệu của người khác.
 */
interface PaymentMethodDefinition {
  id: string;
  name: string;
  provider: string;
  accountLabel: (fullName: string) => string;
  accountValue: string;
  referencePrefix: string;
  fee: number;
}

const definitions: readonly PaymentMethodDefinition[] = [
  {
    id: 'card',
    name: 'Thẻ Visa/Mastercard',
    provider: 'Visa',
    accountLabel: (fullName) => fullName,
    accountValue: 'Chưa liên kết thẻ',
    referencePrefix: 'CARD',
    fee: 0,
  },
  {
    id: 'wallet',
    name: 'Ví điện tử',
    provider: 'MoMo',
    accountLabel: () => 'MoMo',
    accountValue: 'Chưa liên kết ví',
    referencePrefix: 'WALLET',
    fee: 2_500,
  },
  {
    id: 'bank',
    name: 'Chuyển khoản ngân hàng',
    provider: 'Vietcombank',
    accountLabel: (fullName) => `VCB - ${fullName}`,
    accountValue: 'Chưa liên kết tài khoản',
    referencePrefix: 'BANK',
    fee: 0,
  },
  {
    id: 'cash',
    name: 'Tiền mặt sau dịch vụ',
    provider: 'Tiền mặt',
    accountLabel: () => 'Thu tại nhà',
    accountValue: 'Thanh toán cho kỹ thuật viên',
    referencePrefix: 'CASH',
    fee: 0,
  },
];

export function buildPaymentMethods(fullName: string): PaymentMethodView[] {
  return definitions.map((definition) => {
    const accountLabel = definition.accountLabel(fullName);
    return {
      id: definition.id,
      name: definition.name,
      detail: `${definition.provider} - ${definition.accountValue}`,
      accountLabel,
      accountValue: definition.accountValue,
      provider: definition.provider,
      referencePrefix: definition.referencePrefix,
      fee: definition.fee,
    };
  });
}
