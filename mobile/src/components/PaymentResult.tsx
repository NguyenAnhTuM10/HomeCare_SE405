/**
 * Kết quả thanh toán phủ kín màn, dùng chung cho đơn chợ, lịch dịch vụ và khoản nợ: khách vừa rời cổng thanh toán
 * phải thấy ngay tiền đã trả hay chưa. Chỉ mở khi server đã xác nhận, không dựa vào việc cửa sổ cổng đóng lại.
 */
import { Check, X } from 'lucide-react-native';
import { useEffect } from 'react';
import { Modal, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, Card, Confetti, Icon, Mascot, Row, sound, Spacing, T, useTheme } from '@/ui';

export type PaymentReceipt = {
  ok: boolean;
  /** Đã định dạng, ví dụ "2.540.000 đ". */
  amount: string;
  /** Vài dòng nhãn và giá trị: trả cho ai, lúc nào. */
  rows?: [label: string, value: string][];
  /** Chuyện gì xảy ra tiếp theo với số tiền này. */
  next: string;
};

export function PaymentResult({
  receipt,
  primary,
  secondary,
  onClose,
}: {
  receipt: PaymentReceipt | null;
  primary: { label: string; onPress: () => void };
  secondary?: { label: string; onPress: () => void };
  onClose: () => void;
}) {
  const theme = useTheme();
  const ok = receipt?.ok;
  useEffect(() => {
    if (ok) sound('cash');
  }, [ok]);
  if (!receipt) return null;
  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <SafeAreaView style={[styles.page, { backgroundColor: theme.background }]}>
        {ok && <Confetti />}
        <View style={styles.body} accessibilityLiveRegion="assertive">
          <View
            style={[styles.badge, { backgroundColor: ok ? theme.successSoft : theme.warningSoft }]}
          >
            <Icon icon={ok ? Check : X} size="lg" color={ok ? 'success' : 'warning'} />
          </View>
          <T kind="title" style={styles.center} accessibilityRole="header">
            {ok ? 'Thanh toán thành công' : 'Thanh toán chưa thành công'}
          </T>
          <T kind="title" color={ok ? 'success' : 'text'} style={styles.center}>
            {receipt.amount}
          </T>
          {receipt.rows?.length ? (
            <Card>
              {receipt.rows.map(([label, value]) => (
                <Row key={label} style={styles.between}>
                  <T color="textSecondary">{label}</T>
                  <T kind="bodyBold" style={styles.value}>
                    {value}
                  </T>
                </Row>
              ))}
            </Card>
          ) : null}
          <Row>
            <Mascot mood={ok ? 'cheer' : 'think'} size={56} />
            <T style={styles.value}>{receipt.next}</T>
          </Row>
        </View>
        <View style={styles.actions}>
          <Button label={primary.label} onPress={primary.onPress} />
          {secondary && (
            <Button variant="secondary" label={secondary.label} onPress={secondary.onPress} />
          )}
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  body: {
    flex: 1,
    justifyContent: 'center',
    gap: Spacing.three,
    padding: Spacing.four,
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
  },
  badge: {
    width: 96,
    height: 96,
    borderRadius: 48,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: { textAlign: 'center' },
  between: { justifyContent: 'space-between' },
  value: { flex: 1, textAlign: 'left' },
  actions: {
    gap: Spacing.two,
    padding: Spacing.three,
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
  },
});
