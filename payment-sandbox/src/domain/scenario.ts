/** Domain HC-19 ánh xạ lựa chọn thử nghiệm thành kế hoạch gửi IPN.
 * HTTP dùng nhãn tiếng Việt, IPN sender dùng số lượt, độ trễ và chế độ chữ ký. */

export const IPN_SCENARIO_LABEL = {
  normal: 'Bình thường',
  duplicate: 'IPN gửi 2 lần',
  delay: 'IPN trễ 30 giây',
  'bad-signature': 'IPN chữ ký sai',
  // HC-128: cổng đã chốt kết quả nhưng HomeCare không nhận IPN, phải tự đối soát bằng querydr.
  none: 'Không gửi IPN (thử đối soát)',
} as const;

export type IpnScenario = keyof typeof IPN_SCENARIO_LABEL;

export function isIpnScenario(value: string): value is IpnScenario {
  return Object.hasOwn(IPN_SCENARIO_LABEL, value);
}

// ADR-0003 tách các tình huống vận chuyển IPN khỏi kết quả thanh toán của thẻ và QR.
export function ipnPlan(scenario: IpnScenario, configuredDelayMs: number) {
  return {
    copies: scenario === 'none' ? 0 : scenario === 'duplicate' ? 2 : 1,
    delayMs: scenario === 'delay' ? configuredDelayMs : 0,
    corruptSignature: scenario === 'bad-signature',
  };
}
