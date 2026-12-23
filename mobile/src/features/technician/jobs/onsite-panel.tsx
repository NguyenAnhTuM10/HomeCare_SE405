import {
  onsiteSchema,
  repairItemsSchema,
  repairProposalSchema,
  type InspectionRepairCategory,
  type Onsite,
  type RepairItem,
} from '@homecare/shared';
import { randomUUID } from 'expo-crypto';
import { useEffect, useRef, useState } from 'react';
import { Image, Pressable, Text, TextInput, View } from 'react-native';
import { api } from '@/lib/api-client';
import { Capture } from '../reports/capture';
import { photoForm } from '../reports/report';
import { missingQuoteParts, validPrice } from './price';

const money = (n: number) => n.toLocaleString('vi-VN') + ' đ';
type OnsitePanelProps = {
  bookingId: string;
  arrived: boolean;
  state: Onsite | null;
  update: (value: Onsite | null) => void;
  disabled: boolean;
};

export function OnsitePanel(props: OnsitePanelProps) {
  return <OnsiteVisit {...props} allowQuotes />;
}

// HC-118, docs/specs/luong-nghiep-vu.md mục 5.8: ca miễn phí vẫn cần nhắn và báo khách vắng.
export function ArrivalContactPanel(props: Omit<OnsitePanelProps, 'arrived'>) {
  return <OnsiteVisit {...props} arrived allowQuotes={false} />;
}

function OnsiteVisit({
  bookingId,
  arrived,
  state,
  update,
  disabled,
  allowQuotes,
}: OnsitePanelProps & { allowQuotes: boolean }) {
  const [revision, refresh] = useState(0);
  const [cached, setCached] = useState<Onsite | null>(null);
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const greeting = 'Tôi đã đến địa chỉ đặt dịch vụ. Anh/chị có thể ra gặp tôi được không?';
  async function contact() {
    setSending(true);
    try {
      await api('/chats/' + bookingId + '/messages', { method: 'POST', body: { body: greeting } });
      setMessage('Đã gửi tin nhắn cho khách.');
      refresh((v) => v + 1);
    } catch {
      setMessage('Chưa gửi được tin nhắn. Vui lòng thử lại.');
    } finally {
      setSending(false);
    }
  }
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    let active = true,
      timer: ReturnType<typeof setTimeout>;
    async function read(waiting?: string) {
      try {
        const result = onsiteSchema.parse(
          await api(
            '/technician/jobs/' + bookingId + '/onsite' + (waiting ? '?waiting=' + waiting : ''),
          ),
        );
        if (!active) return;
        setCached(result);
        update(result);
        setOffline(false);
        const pending =
          allowQuotes && result.quote?.approved === null ? result.quote.id : undefined;
        if (pending || arrived || result.repair)
          timer = setTimeout(() => void read(pending), pending ? 300 : 10000);
      } catch {
        if (active) {
          update(null);
          setOffline(true);
          timer = setTimeout(() => void read(), 10000);
        }
      }
    }
    void read();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [bookingId, arrived, revision, update, allowQuotes]);
  const current = state ?? (offline ? cached : null);
  const quote = allowQuotes ? current?.quote : null;
  return (
    <View className="gap-3">
      {offline && (
        <Text className="text-rose-700">Chưa cập nhật được trạng thái. Đang thử lại…</Text>
      )}
      {arrived && !state?.canReportNoShow && (
        <Text className="text-sm text-slate-600">
          Nếu khách vắng, hãy nhắn khách qua ứng dụng sau khi đến và chờ đủ 15 phút. Báo đến thủ
          công cần được quản trị viên duyệt.
        </Text>
      )}
      {arrived && !state?.canReportNoShow && (
        <View className="gap-2">
          <Text className="text-slate-700">{greeting}</Text>
          <Pressable
            disabled={sending || disabled || message.startsWith('Đã')}
            onPress={() => void contact()}
            className="items-center rounded-xl bg-sky-50 p-3 disabled:opacity-50"
          >
            <Text className="font-bold text-sky-800">Nhắn khách</Text>
          </Pressable>
          <Text accessibilityLiveRegion="polite">{message}</Text>
        </View>
      )}
      {quote && (
        <Text
          accessibilityLiveRegion="polite"
          className="rounded-xl bg-sky-50 p-3 font-semibold text-sky-900"
        >
          {quote.approved === null
            ? 'Đang chờ khách duyệt'
            : quote.approved
              ? 'Khách đã duyệt'
              : 'Khách đã từ chối'}{' '}
          · {money(quote.amount)}
        </Text>
      )}
      {allowQuotes && current?.repair && (!quote || (!arrived && quote.approved !== null)) && (
        <Proposal
          id={bookingId}
          secondary={!arrived}
          disabled={disabled || offline}
          sent={() => {
            update(null);
            refresh((v) => v + 1);
          }}
        />
      )}
    </View>
  );
}
export function Proposal({
  id,
  category,
  secondary,
  disabled,
  sent,
}: {
  id: string;
  category?: InspectionRepairCategory;
  secondary: boolean;
  disabled: boolean;
  sent: () => void;
}) {
  const [items, setItems] = useState<RepairItem[]>([]);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState('');
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const retry = useRef<{ draft: string; key: string; photoId: string } | null>(null);
  const lock = useRef(false);
  // HC-54 ưu tiên gửi báo cáo khi đang làm. Báo giá bổ sung HC-102 là thao tác phụ.
  const buttonTone = secondary ? 'border border-sky-300' : 'bg-sky-600';
  const buttonText = secondary ? 'text-sky-700' : 'text-white';
  const selected = items.filter((i) => Object.hasOwn(prices, i.code));
  const lines = selected.map((i) => ({ code: i.code, price: Number(prices[i.code]) }));
  const missing = missingQuoteParts(selected, prices, note, photo);
  const ready = missing.length === 0 && selected.length <= 30;
  async function run(submit: boolean) {
    if (lock.current || disabled || (submit && !ready)) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      if (!submit) {
        // §6.2: báo giá kiểm định chỉ dùng hạng mục đúng loại máy.
        const path = category ? '/repair-options?category=' + category : '/repair-items';
        const rows = repairItemsSchema.parse(await api(path));
        if (!rows.length) throw Error('Chưa có hạng mục sửa chữa.');
        setItems(rows);
        return;
      }
      const path = '/bookings/' + id;
      const draft = JSON.stringify({ lines, note, photo });
      if (retry.current?.draft !== draft) {
        const body = await photoForm(photo, 'condition.jpg');
        const { photoId } = await api<{ photoId: string }>(path + '/quote-photos', {
          method: 'POST',
          body,
        });
        retry.current = { draft, key: randomUUID(), photoId };
      }
      const { key, photoId } = retry.current;
      await api(path + '/quotes', {
        method: 'POST',
        idempotencyKey: key,
        body: repairProposalSchema.parse({ lines, note, photos: [photoId] }),
      });
      sent();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không thể tải báo giá.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <View className="gap-3" pointerEvents={busy || disabled ? 'none' : 'auto'}>
      {items.length > 0 && (
        <>
          <Text className="text-lg font-bold text-slate-900">Báo giá tại chỗ</Text>
          {items.map((i) => {
            const on = Object.hasOwn(prices, i.code);
            return (
              <View
                key={i.code}
                className={on ? 'rounded-xl bg-sky-50 p-3' : 'rounded-xl bg-slate-50 p-3'}
              >
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }}
                  onPress={() => {
                    const next = { ...prices };
                    if (on) delete next[i.code];
                    else next[i.code] = '';
                    setPrices(next);
                  }}
                >
                  <Text className="font-bold text-sky-800">
                    {on ? '✓ ' : '＋ '}
                    {i.title}
                  </Text>
                  <Text className="text-slate-600">
                    {money(i.minimum)} – {money(i.maximum)}
                  </Text>
                </Pressable>
                {on && (
                  <>
                    <TextInput
                      editable={!busy}
                      accessibilityLabel={'Giá ' + i.title}
                      placeholder="Nhập giá (đ)"
                      keyboardType="number-pad"
                      className="mt-2 rounded-lg bg-white p-3"
                      value={prices[i.code]}
                      onChangeText={(v) => setPrices({ ...prices, [i.code]: v })}
                    />
                    {!validPrice(i, prices[i.code]) && (
                      <Text className="text-rose-700">Nhập số nguyên trong khung giá trên.</Text>
                    )}
                  </>
                )}
              </View>
            );
          })}
          <TextInput
            editable={!busy}
            multiline
            maxLength={1000}
            value={note}
            onChangeText={setNote}
            placeholder="Ghi chú tình trạng và cách sửa"
            className="min-h-20 rounded-xl border border-slate-300 p-3"
          />
          {!!photo && <Image source={{ uri: photo }} className="h-40 w-full rounded-xl" />}
          <Pressable
            onPress={() => setCamera(true)}
            className="items-center rounded-xl border border-sky-300 p-3"
          >
            <Text className="font-bold text-sky-700">
              {photo ? 'Chụp lại' : 'Chụp ảnh tình trạng'}
            </Text>
          </Pressable>
          {camera && (
            <Capture
              title="Ảnh tình trạng"
              close={(uri) => {
                setCamera(false);
                if (uri) setPhoto(uri);
              }}
            />
          )}
          <Text className="font-bold text-slate-900">
            Tổng đề xuất · {money(lines.reduce((n, l) => n + l.price, 0))}
          </Text>
        </>
      )}
      {/* Phải là !!error: chuỗi rỗng nằm trực tiếp trong <View> gây lỗi "Unexpected text node". */}
      {!!error && <Text className="text-rose-700">{error}</Text>}
      {items.length > 0 && missing.length > 0 && (
        <Text accessibilityLiveRegion="polite" className="text-sm text-slate-600">
          Còn thiếu: {missing.join(', ')}.
        </Text>
      )}
      <Pressable
        accessibilityRole="button"
        disabled={busy || disabled || (items.length > 0 && !ready)}
        onPress={() => void run(items.length > 0)}
        className={`items-center rounded-xl p-3 disabled:opacity-50 ${buttonTone}`}
      >
        <Text className={`font-bold ${buttonText}`}>
          {busy
            ? 'Đang xử lý…'
            : items.length
              ? 'Gửi khách duyệt'
              : category
                ? 'Báo giá sửa'
                : 'Đề xuất báo giá tại chỗ'}
        </Text>
      </Pressable>
    </View>
  );
}
