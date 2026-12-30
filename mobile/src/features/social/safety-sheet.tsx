/** Bảng mã bảo mật mở từ biểu tượng ổ khóa: hai người so dãy số để biết không ai đứng giữa. */
import { StyleSheet, View } from 'react-native';
import { Sheet, Spacing, T } from '@/ui';

export function SafetySheet({
  name,
  safety,
  onClose,
}: {
  name: string;
  safety?: string[];
  onClose: () => void;
}) {
  return (
    <Sheet open title="Mã bảo mật" onClose={onClose}>
      {safety ? (
        <>
          <View style={styles.grid}>
            {safety.map((group, index) => (
              <View key={index} style={styles.cell}>
                <T kind="heading">{group}</T>
              </View>
            ))}
          </View>
          <T>So dãy số này với dãy trên máy của {name}, tốt nhất là khi gặp mặt hoặc gọi điện.</T>
          <T>Hai dãy giống nhau thì chỉ hai bạn đọc được chữ trong tin nhắn.</T>
          <T>
            Đổi máy thì dãy số đổi và máy mới không đọc được tin cũ; món đồ, bài viết gửi kèm thì
            HomeCare vẫn biết là món nào, bài nào.
          </T>
        </>
      ) : (
        <T color="textSecondary">Chưa có mã bảo mật: {name} cần mở bản app mới.</T>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingVertical: Spacing.two },
  cell: { width: '33.33%', alignItems: 'center', paddingVertical: Spacing.one },
});
