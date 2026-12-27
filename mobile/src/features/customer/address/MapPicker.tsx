/**
 * Bản đồ chọn ghim địa chỉ (HC-32) cho biểu mẫu Đặt lịch và Hồ sơ.
 * Giữ ghim giữa khung và trả tọa độ tâm sau mỗi thao tác chọn điểm.
 */
import { MapPin } from 'lucide-react-native';
import { useMemo, useRef, useState } from 'react';
import { Animated, Linking, PanResponder, Platform, Pressable, Text, View } from 'react-native';
import { AuthImage } from '@/components/AuthImage';
import { mediaSource } from '@/lib/media';
import { shiftMapCenter, tilesAtCenter, type Point } from '../tracking/map';

const height = 280;
const minZoom = 12;
const maxZoom = 19;
const layerStyle = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 };
// Trình duyệt cần giữ thao tác chạm trên bản đồ thay vì chuyển sang cuộn trang.
const touchStyle = Platform.OS === 'web' ? { touchAction: 'none' as const } : {};

export function MapPicker({
  center,
  zoom,
  disabled,
  onInteraction,
  onZoom,
  onSelect,
}: {
  center: Point;
  zoom: number;
  disabled: boolean;
  onInteraction: () => void;
  onZoom: (zoom: number) => void;
  onSelect: (point: Point) => void;
}) {
  const [width, setWidth] = useState(0);
  const [failedTiles, setFailedTiles] = useState<ReadonlySet<string>>(() => new Set());
  const [drag] = useState(() => new Animated.ValueXY());
  const start = useRef({ x: 0, y: 0 });
  const tiles = useMemo(
    () => (width > 0 ? tilesAtCenter(center, zoom, width, height) : []),
    [center, width, zoom],
  );

  const { panHandlers } = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => !disabled,
        onPanResponderTerminationRequest: () => false,
        onShouldBlockNativeResponder: () => true,
        onPanResponderGrant: ({ nativeEvent }) => {
          start.current = { x: nativeEvent.locationX, y: nativeEvent.locationY };
          onInteraction();
        },
        // Chỉ dịch lớp ảnh đang có khi kéo để không tải thêm ô giữa thao tác.
        onPanResponderMove: (_, { dx, dy }) => drag.setValue({ x: dx, y: dy }),
        onPanResponderRelease: (_, { dx, dy }) => {
          drag.setValue({ x: 0, y: 0 });
          if (disabled) return;
          if (Math.hypot(dx, dy) >= 4) {
            onSelect(shiftMapCenter(center, zoom, dx, dy));
          } else {
            onSelect(
              shiftMapCenter(
                center,
                zoom,
                width / 2 - start.current.x,
                height / 2 - start.current.y,
              ),
            );
          }
        },
        onPanResponderTerminate: () => drag.setValue({ x: 0, y: 0 }),
      }),
    [center, disabled, drag, onInteraction, onSelect, width, zoom],
  );

  return (
    <View
      className="overflow-hidden rounded-3xl bg-slate-200"
      style={{ height }}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      {/* Ô ảnh rộng hơn khung nên phải cắt ở lớp riêng: nếu tràn ra khung ngoài, trình duyệt tự cuộn khung khi
          nút + − nhận tiêu điểm và ghim lệch khỏi tâm thật. */}
      <View pointerEvents="none" style={{ ...layerStyle, overflow: 'hidden' }}>
        <Animated.View style={{ ...layerStyle, transform: drag.getTranslateTransform() }}>
          {tiles.map((tile) => (
            <AuthImage
              key={tile.path}
              source={mediaSource(tile.path)}
              onError={() => setFailedTiles((current) => new Set(current).add(tile.path))}
              onLoad={() =>
                setFailedTiles((current) => {
                  if (!current.has(tile.path)) return current;
                  const next = new Set(current);
                  next.delete(tile.path);
                  return next;
                })
              }
              style={{
                position: 'absolute',
                left: tile.left,
                top: tile.top,
                width: 256.5,
                height: 256.5,
              }}
            />
          ))}
        </Animated.View>
      </View>
      <View collapsable={false} style={{ ...layerStyle, ...touchStyle }} {...panHandlers} />
      <View
        pointerEvents="none"
        className="absolute items-center"
        style={{ left: width / 2 - 16, top: height / 2 - 30 }}
        accessibilityLabel="Ghim địa chỉ"
      >
        <MapPin color="#fff" fill="#059669" size={32} />
      </View>
      {tiles.some((tile) => failedTiles.has(tile.path)) && (
        <Text pointerEvents="none" className="absolute left-2 top-2 bg-white px-2 text-xs">
          Không tải được một phần bản đồ
        </Text>
      )}
      <View className="absolute right-2 top-2 gap-1">
        {[
          { step: 1, label: 'Phóng to bản đồ', symbol: '+' },
          { step: -1, label: 'Thu nhỏ bản đồ', symbol: '−' },
        ].map(({ step, label, symbol }) => {
          const next = zoom + step;
          const atLimit = next < minZoom || next > maxZoom;
          return (
            <Pressable
              key={label}
              accessibilityRole="button"
              accessibilityLabel={label}
              disabled={disabled || atLimit}
              className={`h-11 w-11 items-center justify-center rounded-xl bg-white ${disabled || atLimit ? 'opacity-50' : ''}`}
              onPress={() => {
                onInteraction();
                onZoom(next);
              }}
            >
              <Text className="text-xl font-semibold text-slate-900">{symbol}</Text>
            </Pressable>
          );
        })}
      </View>
      {zoom === minZoom && (
        <Text className="absolute bottom-0 left-0 bg-white px-2 py-1 text-xs">Thu nhỏ tối đa</Text>
      )}
      {zoom === maxZoom && (
        <Text className="absolute bottom-0 left-0 bg-white px-2 py-1 text-xs">Phóng to tối đa</Text>
      )}
      <Text
        accessibilityRole="link"
        onPress={() => void Linking.openURL('https://www.openstreetmap.org/copyright')}
        className="absolute bottom-0 right-0 bg-white px-2 py-1 text-xs text-slate-700"
      >
        © OpenStreetMap contributors
      </Text>
    </View>
  );
}
