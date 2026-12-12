import { Check, type LucideIcon } from 'lucide-react-native';
import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';

export function BookingPanel({
  title,
  icon: Icon,
  children,
}: {
  title: string;
  icon: LucideIcon;
  children: ReactNode;
}) {
  return (
    <View className="gap-4 rounded-3xl border border-slate-200 bg-white p-4">
      <View className="flex-row items-center gap-3">
        <View className="h-10 w-10 items-center justify-center rounded-2xl bg-slate-100">
          <Icon size={20} color="#334155" />
        </View>
        <Text accessibilityRole="header" className="flex-1 text-lg font-bold text-slate-950">
          {title}
        </Text>
      </View>
      {children}
    </View>
  );
}

export function BookingChoice({
  title,
  detail,
  icon: Icon,
  selected,
  onPress,
  disabled,
  multiple,
}: {
  title: string;
  detail?: string;
  icon?: LucideIcon;
  selected: boolean;
  onPress: () => void;
  disabled?: boolean;
  multiple?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole={multiple ? 'checkbox' : 'radio'}
      accessibilityState={{ checked: selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      className={`min-h-12 flex-row items-center gap-3 rounded-2xl border px-3 py-3 ${
        selected ? 'border-indigo-400 bg-indigo-50' : 'border-slate-200 bg-slate-50'
      }`}
    >
      {Icon && (
        <View
          className={`h-9 w-9 items-center justify-center rounded-xl ${selected ? 'bg-indigo-600' : 'bg-white'}`}
        >
          <Icon size={18} color={selected ? '#ffffff' : '#475569'} />
        </View>
      )}
      <View className="flex-1 gap-1">
        <Text className="text-sm font-bold text-slate-950">{title}</Text>
        {!!detail && <Text className="text-sm leading-5 text-slate-600">{detail}</Text>}
      </View>
      <View
        className={`h-5 w-5 items-center justify-center border ${
          multiple ? 'rounded-md' : 'rounded-full'
        } ${selected ? 'border-indigo-600 bg-indigo-600' : 'border-slate-300 bg-white'}`}
      >
        {selected && <Check size={13} color="#ffffff" />}
      </View>
    </Pressable>
  );
}

export function BookingChip({
  title,
  selected,
  onPress,
  disabled,
}: {
  title: string;
  selected: boolean;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      className={`min-h-11 items-center justify-center rounded-xl border px-3 py-2 ${
        selected ? 'border-indigo-600 bg-indigo-600' : 'border-slate-200 bg-white'
      } ${disabled ? 'opacity-50' : ''}`}
    >
      <Text className={`text-sm font-semibold ${selected ? 'text-white' : 'text-slate-700'}`}>
        {title}
      </Text>
    </Pressable>
  );
}

export function BookingField({ label, ...props }: { label: string } & TextInputProps) {
  return (
    <View className="gap-2">
      <Text className="text-sm font-semibold text-slate-700">{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor="#64748b"
        className="min-h-12 rounded-2xl border border-slate-200 bg-slate-50 px-3 py-3 text-base text-slate-950"
        {...props}
      />
    </View>
  );
}

export function BookingButton({
  label,
  onPress,
  disabled,
  busy,
  variant = 'primary',
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  variant?: 'primary' | 'secondary' | 'confirm';
}) {
  const background =
    variant === 'confirm'
      ? 'bg-indigo-400'
      : variant === 'secondary'
        ? 'border border-slate-200 bg-white'
        : 'bg-indigo-600';
  const foreground = variant === 'primary' ? 'text-white' : 'text-slate-950';

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled || !!busy, busy }}
      disabled={disabled || busy}
      onPress={onPress}
      className={`min-h-12 flex-row items-center justify-center gap-2 rounded-2xl px-4 py-3
        ${background} ${disabled ? 'opacity-50' : ''}`}
    >
      {busy && <ActivityIndicator color={variant === 'primary' ? '#ffffff' : '#334155'} />}
      <Text className={`text-center text-sm font-bold ${foreground}`}>{label}</Text>
    </Pressable>
  );
}

export function BookingNotice({ message, error = false }: { message: string; error?: boolean }) {
  return (
    <View
      className={`rounded-2xl border px-3 py-3 ${
        error ? 'border-rose-200 bg-rose-50' : 'border-sky-200 bg-sky-50'
      }`}
    >
      <Text
        accessibilityRole={error ? 'alert' : undefined}
        accessibilityLiveRegion={error ? 'assertive' : 'polite'}
        className={`text-sm leading-5 ${error ? 'text-rose-800' : 'text-sky-900'}`}
      >
        {message}
      </Text>
    </View>
  );
}

export function BookingLoading({ label }: { label: string }) {
  return (
    <View className="min-h-11 flex-row items-center gap-2">
      <ActivityIndicator color="#4f46e5" />
      <Text accessibilityLiveRegion="polite" className="text-sm text-slate-600">
        {label}
      </Text>
    </View>
  );
}
