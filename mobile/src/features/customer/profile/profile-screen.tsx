/**
 * Bố cục màn con của Hồ sơ (HC-32), dùng cho thông tin cá nhân và sổ địa chỉ.
 * Nút trên tiêu đề và nút Back Android gọi cùng một hành động.
 */
import { router, useFocusEffect } from 'expo-router';
import { ArrowLeft } from 'lucide-react-native';
import { useCallback, type ReactNode } from 'react';
import { BackHandler, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

function backToProfile() {
  router.navigate('/customer/profile');
}

export function ProfileScreen({
  title,
  onBack = backToProfile,
  children,
}: {
  title: string;
  onBack?: () => void;
  children: ReactNode;
}) {
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== 'android') return;
      // Chỉ nhận Back khi màn đang mở để các tab khác vẫn dùng điều hướng sẵn có.
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        onBack();
        return true;
      });
      return () => subscription.remove();
    }, [onBack]),
  );

  return (
    <SafeAreaView className="flex-1 bg-slate-50">
      <View className="flex-row items-center gap-3 border-b border-slate-200 bg-white px-4 py-3">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Quay lại"
          className="rounded-full bg-slate-100 p-3"
          onPress={onBack}
        >
          <ArrowLeft size={20} color="#334155" />
        </Pressable>
        <Text accessibilityRole="header" className="flex-1 text-lg font-bold text-slate-950">
          {title}
        </Text>
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" className="flex-1">
        <View className="mx-auto w-full max-w-2xl gap-4 p-4">{children}</View>
      </ScrollView>
    </SafeAreaView>
  );
}
