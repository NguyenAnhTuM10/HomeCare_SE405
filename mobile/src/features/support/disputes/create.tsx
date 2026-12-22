/**
 * Màn tạo khiếu nại HC-99 từ chi tiết lịch.
 * Chụp minh chứng, tải qua /disputes/photos rồi POST /disputes.
 */
import { DISPUTE_DESCRIPTION_MAX, DISPUTE_PHOTOS_MAX } from '@homecare/shared';
import { randomUUID } from 'expo-crypto';
import { router, useLocalSearchParams } from 'expo-router';
import { Camera } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Capture } from '@/features/technician/reports/capture';
import { ApiError } from '@/lib/api-client';
import { Focused, leaveSupport, SupportScreen } from '../screen';
import { Photos } from './photos';
import { submitDispute } from './api';
import {
  type Attempt,
  type Kind,
  disputeError,
  kinds,
  labels,
  nextAttempt,
  validForm,
} from './state';

export default function NewDispute() {
  const { bookingId, window, domain, code } = useLocalSearchParams<{
    bookingId: string;
    window: string;
    domain: string;
    code: string;
  }>();
  return (
    <Focused>
      <Form
        key={bookingId}
        bookingId={bookingId}
        warranty={window === 'warranty'}
        domain={domain}
        code={code}
      />
    </Focused>
  );
}

function Form({
  bookingId,
  warranty,
  domain,
  code,
}: {
  bookingId: string;
  warranty: boolean;
  domain: string;
  code: string;
}) {
  const [kind, setKind] = useState<Kind>(kinds(warranty, domain)[0] ?? 'SERVICE_QUALITY');
  const [description, setDescription] = useState('');
  const [uris, setUris] = useState<string[]>([]);
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const attempt = useRef<Attempt | null>(null);
  const sending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const valid = !!bookingId && validForm(kind, description, uris.length, warranty, domain);
  async function send() {
    if (sending.current || !valid) return;
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      const input = { bookingId, kind, description: description.trim() };
      attempt.current = nextAttempt(attempt.current, input, uris, randomUUID);
      await submitDispute(input, uris, attempt.current);
      if (mounted.current) router.replace('/customer/disputes');
    } catch (cause) {
      const code = cause instanceof ApiError ? cause.code : undefined;
      // Khóa ảnh bị từ chối không thể dùng lại, lần sau phải tải lại ảnh.
      if (code === 'DISPUTE_PHOTO_MISSING') attempt.current = null;
      setError(disputeError(code));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  return (
    <SupportScreen
      title="Khiếu nại"
      back={() => {
        if (!busy) leaveSupport(bookingId);
      }}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 20, gap: 16 }}
      >
        <View className="gap-2">
          <Text className="font-semibold text-indigo-700">Lịch {code}</Text>
          <Text className="text-sm leading-5 text-slate-600">
            {domain === 'REPAIR'
              ? 'Trong 24 giờ đầu, bạn có thể chọn mọi loại. Sau đó, chỉ nhận bảo hành / làm lại đến hết 7 ngày kể từ khi hoàn tất.'
              : 'Gửi trong 24 giờ kể từ khi lịch hoàn tất.'}
          </Text>
        </View>
        <Text className="font-bold text-slate-950">Loại khiếu nại</Text>
        <View className="gap-2">
          {kinds(warranty, domain).map((value) => (
            <Pressable
              key={value}
              accessibilityRole="radio"
              accessibilityState={{ checked: value === kind }}
              disabled={busy}
              onPress={() => {
                setKind(value);
                setError('');
              }}
              className={
                value === kind
                  ? 'rounded-xl border border-indigo-500 bg-indigo-50 p-4'
                  : 'rounded-xl border border-slate-200 bg-white p-4'
              }
            >
              <Text className={value === kind ? 'font-bold text-indigo-700' : 'text-slate-800'}>
                {labels[value]}
              </Text>
            </Pressable>
          ))}
        </View>
        <View className="gap-2">
          <Text className="font-bold text-slate-950">Mô tả sự cố</Text>
          <TextInput
            accessibilityLabel="Mô tả sự cố"
            className="min-h-32 rounded-xl border border-slate-200 bg-white p-4 text-base text-slate-950"
            multiline
            textAlignVertical="top"
            editable={!busy}
            value={description}
            onChangeText={(text) => {
              setDescription(text);
              setError('');
            }}
            maxLength={DISPUTE_DESCRIPTION_MAX}
            placeholder="Điều gì đã xảy ra trong lần sử dụng dịch vụ này?"
          />
          <Text className="text-right text-xs text-slate-600">
            Tối thiểu 10 ký tự · {description.trim().length}/{DISPUTE_DESCRIPTION_MAX}
          </Text>
        </View>
        <Text className="font-bold text-slate-950">
          Ảnh minh chứng ({uris.length}/6) · Tối thiểu 1 ảnh
        </Text>
        <Photos
          sources={uris.map((uri) => ({ uri }))}
          remove={
            busy
              ? undefined
              : (index) => {
                  setUris(uris.filter((_, i) => i !== index));
                  setError('');
                }
          }
        />
        {uris.length < DISPUTE_PHOTOS_MAX && (
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            className="min-h-12 flex-row items-center justify-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50"
            onPress={() => setCamera(true)}
          >
            <Camera color="#4338ca" size={20} />
            <Text className="font-semibold text-indigo-700">Chụp ảnh</Text>
          </Pressable>
        )}
        {!!error && (
          <Text accessibilityRole="alert" className="text-rose-700">
            {error}
          </Text>
        )}
        <Pressable
          accessibilityRole="button"
          disabled={!valid || busy}
          className="items-center rounded-xl bg-indigo-600 p-4 disabled:opacity-50"
          onPress={() => void send()}
        >
          <Text className="font-bold text-white">{busy ? 'Đang gửi…' : 'Gửi khiếu nại'}</Text>
        </Pressable>
      </ScrollView>
      {camera && (
        <Capture
          title="Ảnh minh chứng"
          close={(uri) => {
            setCamera(false);
            if (uri) {
              setUris([...uris, uri]);
              setError('');
            }
          }}
        />
      )}
    </SupportScreen>
  );
}
