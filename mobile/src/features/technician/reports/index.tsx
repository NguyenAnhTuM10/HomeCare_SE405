import type { TechnicianJob } from '@homecare/shared';
import { useFocusEffect } from 'expo-router';
import { Camera, Check } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Image, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, ApiError } from '@/lib/api-client';
import { Capture } from './capture';
import { submitReport, type Phase, type Photos } from './report';
import { syncTracking } from '@/lib/location';

const labels = { before: 'Trước khi làm', after: 'Sau khi làm' };
const tasks = ['Đã thực hiện đủ hạng mục', 'Đã kiểm tra kết quả', 'Đã dọn sạch khu vực làm việc'];
function message(e: unknown) {
  return e instanceof ApiError ? e.message : 'Có lỗi xảy ra. Vui lòng thử lại.';
}

export default function TechnicianReportsScreen() {
  const [jobs, setJobs] = useState<TechnicianJob[]>([]);
  const [selected, select] = useState<TechnicianJob>();
  const [status, setStatus] = useState('');
  const [reload, refresh] = useState(0);
  useFocusEffect(
    useCallback(() => {
      if (selected) return;
      let active = true;
      setJobs([]);
      setStatus(reload ? 'Đang cập nhật…' : 'Đang tải công việc…');
      api<TechnicianJob[]>('/technician/jobs?status=IN_PROGRESS&limit=50')
        .then((data) => {
          if (active) {
            setJobs(data);
            setStatus(
              data.length ? 'Chọn công việc đang thực hiện' : 'Chưa có công việc đang thực hiện.',
            );
          }
        })
        .catch((e) => {
          if (active) setStatus(message(e));
        });
      return () => {
        active = false;
      };
    }, [selected, reload]),
  );
  return (
    <SafeAreaView edges={['top', 'left', 'right']} className="flex-1 bg-slate-50">
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 20, gap: 16 }}
      >
        <Text className="text-2xl font-bold text-slate-900">Báo cáo hoàn thành</Text>
        {selected ? (
          <ReportForm job={selected} back={() => select(undefined)} />
        ) : (
          <>
            <Text className="text-slate-600">{status}</Text>
            {jobs.map((job) => (
              <Pressable
                key={job.id}
                onPress={() => select(job)}
                className="rounded-2xl border border-slate-200 bg-white p-4"
              >
                <Text className="font-bold text-sky-700">{job.code}</Text>
                <Text className="mt-1 text-lg font-semibold">{job.serviceName}</Text>
                <Text>
                  {job.customer.fullName} · {job.customer.ward}
                </Text>
              </Pressable>
            ))}
            <Pressable onPress={() => refresh((n) => n + 1)}>
              <Text className="p-3 text-center font-bold text-sky-700">Tải lại</Text>
            </Pressable>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function ReportForm({ job, back }: { job: TechnicianJob; back: () => void }) {
  const [photos, setPhotos] = useState<Photos>({ before: '', after: '' });
  const [phase, open] = useState<Phase>();
  const [checked, tick] = useState<string[]>([]);
  const [note, edit] = useState('');
  const [busy, lock] = useState(false);
  const [error, fail] = useState('');
  const [done, finish] = useState(false);
  async function send() {
    lock(true);
    fail('');
    try {
      await submitReport(job.id, photos, note);
      void syncTracking({ bookingId: job.id, status: 'WORK_DONE' });
      finish(true);
    } catch (e) {
      fail(message(e));
    } finally {
      lock(false);
    }
  }
  if (done)
    return (
      <View className="rounded-2xl bg-emerald-50 p-5">
        <Text className="text-lg font-bold text-emerald-800">Đã gửi báo cáo {job.code}</Text>
        <Pressable onPress={back}>
          <Text className="mt-4 text-sky-700">Về danh sách</Text>
        </Pressable>
      </View>
    );
  return (
    <>
      <View className="rounded-2xl bg-white p-4">
        <Text className="font-bold text-sky-900">
          {job.code} · {job.serviceName}
        </Text>
        <Text className="mt-2 text-slate-600">
          {[
            job.customer.fullName,
            job.customer.address?.line1,
            job.customer.ward,
            job.customer.district,
          ]
            .filter(Boolean)
            .join(' · ')}
        </Text>
        <Pressable disabled={busy} onPress={back}>
          <Text className="mt-2 text-sky-700">Đổi công việc</Text>
        </Pressable>
      </View>
      <Text className="text-lg font-bold">Ảnh hiện trường</Text>
      <View className="flex-row gap-3">
        {(['before', 'after'] as const).map((p) => (
          <Pressable
            key={p}
            disabled={busy}
            onPress={() => open(p)}
            className="flex-1 items-center gap-2 rounded-2xl border border-dashed border-sky-400 bg-white p-3"
          >
            <Text className="font-semibold">{labels[p]}</Text>
            {photos[p] ? (
              <Image source={{ uri: photos[p] }} className="h-28 w-full rounded-xl" />
            ) : (
              <View className="h-28 justify-center">
                <Camera color="#0284c7" size={32} />
              </View>
            )}
            <Text className="font-semibold text-sky-700">
              {photos[p] ? 'Chụp lại' : 'Chụp ảnh'}
            </Text>
          </Pressable>
        ))}
      </View>
      {phase && (
        <Capture
          title={labels[phase]}
          close={(uri) => {
            if (uri) setPhotos({ ...photos, [phase]: uri });
            open(undefined);
          }}
        />
      )}
      <Text className="font-semibold">Ghi chú công việc</Text>
      <TextInput
        editable={!busy}
        value={note}
        onChangeText={edit}
        multiline
        maxLength={2000}
        textAlignVertical="top"
        placeholder="Ghi chú công việc (không bắt buộc)"
        className="min-h-24 rounded-xl border border-slate-200 bg-white p-4"
      />
      <View className="gap-4 rounded-2xl bg-white p-4">
        <Text className="text-lg font-bold">
          Kiểm tra hoàn thành · {checked.length}/{tasks.length}
        </Text>
        {tasks.map((task) => {
          const on = checked.includes(task);
          return (
            <Pressable
              key={task}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              disabled={busy}
              className="flex-row items-center gap-3 py-1"
              onPress={() => tick(on ? checked.filter((t) => t !== task) : [...checked, task])}
            >
              <View
                className={
                  on ? 'rounded-md bg-sky-600 p-1' : 'h-6 w-6 rounded-md border border-slate-300'
                }
              >
                {on && <Check size={16} color="white" />}
              </View>
              <Text className="flex-1">{task}</Text>
            </Pressable>
          );
        })}
      </View>

      {!!error && <Text className="text-red-700">{error}</Text>}
      <Pressable
        disabled={busy || !photos.before || !photos.after || checked.length !== tasks.length}
        onPress={send}
        className="rounded-2xl bg-slate-950 p-4 disabled:opacity-40"
      >
        <Text className="text-center font-bold text-white">
          {busy ? 'Đang gửi…' : 'Xác nhận hoàn thành'}
        </Text>
      </Pressable>
    </>
  );
}
