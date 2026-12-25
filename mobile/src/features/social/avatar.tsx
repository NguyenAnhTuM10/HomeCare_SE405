/** Ảnh đại diện tròn: ảnh thật nếu có, không thì chữ cái đầu của tên trên nền nhạt. */
import { StyleSheet, View } from 'react-native';
import { AuthImage } from '@/components/AuthImage';
import { T, useTheme } from '@/ui';
import { mediaSource } from '@/lib/media';

export function Avatar({
  name,
  path,
  size = 44,
}: {
  name: string;
  path: string | null;
  size?: number;
}) {
  const theme = useTheme();
  const box = { width: size, height: size, borderRadius: size / 2 };
  return (
    <View style={[styles.box, box, { backgroundColor: theme.marker }]} aria-hidden>
      {path ? (
        <AuthImage source={mediaSource(path)} style={box} />
      ) : (
        <T kind={size >= 64 ? 'title' : 'heading'} color="questionText">
          {[...name][0]?.toLocaleUpperCase('vi')}
        </T>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
});
