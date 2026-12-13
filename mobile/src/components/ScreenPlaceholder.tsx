import type { ReactNode } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

interface ScreenPlaceholderProps {
  /** Copied from the prototype: the small uppercase line above the title. */
  eyebrow: string;
  title: string;
  description: string;
  /** Jira ticket that finishes this screen, e.g. "HC-98". */
  ticket?: string;
  children?: ReactNode;
}

/**
 * Scaffold screen for one app tab. The layout and copy follow the prototype; each owner replaces
 * the dashed card with the real content in their own folder under `src/features/`.
 */
export function ScreenPlaceholder({
  eyebrow,
  title,
  description,
  ticket,
  children,
}: ScreenPlaceholderProps) {
  return (
    <SafeAreaView className="flex-1 bg-slate-50" edges={['top']}>
      <ScrollView
        className="flex-1"
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 24, paddingBottom: 32 }}
      >
        <Text className="text-xs font-semibold uppercase tracking-wide text-slate-500">
          {eyebrow}
        </Text>
        <Text className="mt-1 text-2xl font-bold text-slate-950">{title}</Text>
        <Text className="mt-2 text-sm leading-6 text-slate-500">{description}</Text>

        <View className="mt-6 rounded-2xl border border-dashed border-slate-300 bg-white p-5">
          <Text className="text-sm font-bold text-slate-950">Màn hình đang được dựng</Text>
          <Text className="mt-2 text-sm leading-6 text-slate-500">
            {ticket
              ? `Nội dung thật của màn này hoàn thiện ở ${ticket}.`
              : 'Nội dung thật của màn này sẽ được nối API ở ticket tương ứng.'}
          </Text>
        </View>

        {children}
      </ScrollView>
    </SafeAreaView>
  );
}
