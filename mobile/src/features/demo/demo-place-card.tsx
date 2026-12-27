/**
 * Công cụ trình bày: bấm trên cả máy khách lẫn máy thợ để hai bên ở cùng một chỗ, đúng nơi đang đứng.
 * Chỉ hiện khi server bật DEMO_TOOLS; production trả 404 nên thẻ này không bao giờ xuất hiện.
 */
import type { DemoPlaceResult } from '@homecare/shared';
import {
  Accuracy,
  getCurrentPositionAsync,
  requestForegroundPermissionsAsync,
} from 'expo-location';
import { useState } from 'react';
import { useAuth } from '@/auth/auth-context';
import { api, ApiError } from '@/lib/api-client';
import { queryClient, useLoad } from '@/lib/query';
import { Button, Card, T } from '@/ui';

// Lệch quá mức này thì thợ có thể đứng cạnh khách mà app vẫn chưa báo "đã đến" (vùng 100 m).
const GOOD_ACCURACY_M = 60;

export function DemoPlaceCard() {
  const technician = useAuth().user?.role === 'TECHNICIAN';
  const enabled = useLoad('demo-place', () => api<{ enabled: boolean }>('/demo/place'), {
    freshMs: 600_000,
  });
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string>();
  const [error, setError] = useState<string>();

  if (!enabled.data?.enabled) return null;

  async function markPlace() {
    setBusy(true);
    setDone(undefined);
    setError(undefined);
    try {
      if (!(await requestForegroundPermissionsAsync()).granted) {
        setError('Hãy cho phép HomeCare dùng vị trí rồi bấm lại.');
        return;
      }
      const { coords } = await getCurrentPositionAsync({ accuracy: Accuracy.High });
      const result = await api<DemoPlaceResult>('/demo/place', {
        method: 'POST',
        body: { lat: coords.latitude, lng: coords.longitude },
      });
      // Địa chỉ mặc định, đơn mẫu và khu vực thợ vừa đổi: màn nào đang nhớ cũng phải tải lại.
      void queryClient.invalidateQueries();
      const off = Math.round(coords.accuracy ?? 0);
      const note =
        off > GOOD_ACCURACY_M ? ` GPS đang lệch khoảng ${off} m, ra gần cửa sổ rồi bấm lại.` : '';
      setDone(
        (technician
          ? `Đang nhận việc tại ${result.place}.`
          : `Địa chỉ mặc định: ${result.place}. Đã dời ${result.movedBookings} đơn mẫu về đây.`) +
          note,
      );
    } catch (cause) {
      setError(
        cause instanceof ApiError ? cause.message : 'Chưa lấy được vị trí. Bật GPS rồi bấm lại.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <T kind="bodyBold">Công cụ trình bày</T>
      <T kind="small" color="textSecondary">
        {technician
          ? 'Lấy chỗ bạn đang đứng làm nơi nhận việc, để đơn đặt ở đây về ngay máy này.'
          : 'Lấy chỗ bạn đang đứng làm địa chỉ đặt lịch, và dời các đơn mẫu về đây.'}
      </T>
      <Button
        label="Trình bày tại đây"
        variant="secondary"
        loading={busy}
        onPress={() => void markPlace()}
      />
      {done ? (
        <T kind="small" color="success" accessibilityLiveRegion="polite">
          {done}
        </T>
      ) : null}
      {error ? (
        <T kind="small" color="warning" accessibilityLiveRegion="polite">
          {error}
        </T>
      ) : null}
    </Card>
  );
}
