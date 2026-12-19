import { CheckCircle2, XCircle } from 'lucide-react-native';
import { View, Pressable, Text } from 'react-native';

export function OfferActions({
  saving,
  accept,
  decline,
}: {
  saving: boolean;
  accept: () => void;
  decline: () => void;
}) {
  return (
    <View className="flex-row flex-wrap gap-2">
      <Pressable
        accessibilityRole="button"
        disabled={saving}
        onPress={accept}
        className="min-h-11 flex-row items-center gap-2 rounded-xl bg-emerald-600 px-3 disabled:opacity-50"
      >
        <CheckCircle2 size={16} color="white" />
        <Text className="text-sm font-bold text-white">Nhận công việc</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        disabled={saving}
        onPress={decline}
        className="min-h-11 flex-row items-center gap-2 rounded-xl border border-rose-200 bg-white px-3 disabled:opacity-50"
      >
        <XCircle size={16} color="#e11d48" />
        <Text className="text-sm font-bold text-rose-600">Từ chối</Text>
      </Pressable>
    </View>
  );
}
