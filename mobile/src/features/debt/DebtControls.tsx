import { Pressable, Text, View } from 'react-native';

export function DebtButton({
  label,
  onPress,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      className={
        disabled
          ? 'min-h-12 justify-center rounded-2xl bg-slate-400 px-4'
          : 'min-h-12 justify-center rounded-2xl bg-sky-700 px-4 active:bg-sky-900'
      }
    >
      <Text className="text-center font-bold text-white">{label}</Text>
    </Pressable>
  );
}

export function DebtError({ error, refresh }: { error: string; refresh: () => void }) {
  if (!error) return null;
  return (
    <View className="gap-2 rounded-2xl bg-rose-50 p-4">
      <Text accessibilityRole="alert" className="text-rose-900">
        {error}
      </Text>
      <Pressable accessibilityRole="button" onPress={refresh} className="min-h-11 justify-center">
        <Text className="font-bold text-rose-900">Cập nhật lại</Text>
      </Pressable>
    </View>
  );
}
