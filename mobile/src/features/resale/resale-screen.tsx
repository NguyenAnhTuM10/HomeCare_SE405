/**
 * Bố cục chung của màn người bán theo khung đặt lịch HomeCare (spec mục 11).
 * Giữ thanh thao tác cố định và khu vực nhập cuộn được khi mở bàn phím.
 */
import { router, useFocusEffect } from 'expo-router';
import { ArrowLeft } from 'lucide-react-native';
import { useCallback, useState, type ReactNode, type Ref } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
  type ScrollViewInstance,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  BookingButton,
  BookingLoading,
  BookingNotice,
} from '@/features/customer/booking/booking-controls';
import { resaleError } from './resale-api';

export function ResaleScreen({
  title,
  back,
  footer,
  scrollRef,
  children,
}: {
  title: string;
  back?: () => void;
  footer?: ReactNode;
  scrollRef?: Ref<ScrollViewInstance>;
  children: ReactNode;
}) {
  return (
    <SafeAreaView className="flex-1 bg-slate-50">
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View className="flex-row items-center gap-3 border-b border-slate-200 bg-white px-4 py-3">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Quay lại"
            onPress={
              back ??
              (() => (router.canGoBack() ? router.back() : router.replace('/customer/resale/mine')))
            }
            className="h-11 w-11 items-center justify-center rounded-2xl bg-indigo-100"
          >
            <ArrowLeft size={21} color="#4338ca" />
          </Pressable>
          <Text accessibilityRole="header" className="flex-1 text-xl font-bold text-slate-950">
            {title}
          </Text>
        </View>
        <ScrollView
          ref={scrollRef}
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          contentContainerClassName="gap-4 p-4"
        >
          {children}
        </ScrollView>
        {footer && (
          <View className="gap-2 border-t border-slate-200 bg-white px-4 py-3">{footer}</View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

type Resource<T> = { version: number; data?: T; error?: string; loading?: boolean };

// Mục 11: tải lại khi quay về từ hồ sơ hoặc chi tiết, bỏ phản hồi của màn đã rời đi.
export function useResaleResource<T>(load: () => Promise<T>) {
  const [resource, setResource] = useState<Resource<T>>({ version: 0, loading: true });
  const [version, setVersion] = useState(0);
  useFocusEffect(
    useCallback(() => {
      let active = true;
      setResource((current) => ({ ...current, version, loading: true }));
      void load().then(
        (data) => {
          if (active) setResource({ version, data });
        },
        (cause: unknown) => {
          if (active) setResource({ version, error: resaleError(cause) });
        },
      );
      return () => {
        active = false;
      };
    }, [load, version]),
  );
  return {
    ...(resource.version === version
      ? resource
      : { loading: true, data: undefined, error: undefined }),
    reload: () => {
      setVersion((current) => current + 1);
    },
    setData: (data: T) => setResource({ version, data }),
  };
}

export function ResaleLoading({
  label,
  error,
  retry,
}: {
  label: string;
  error?: string;
  retry: () => void;
}) {
  if (!error) return <BookingLoading label={label} />;
  return (
    <>
      <BookingNotice message={error} error />
      <BookingButton label="Thử lại" onPress={retry} />
    </>
  );
}
