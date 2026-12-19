import type { CustomerTracking } from '@homecare/shared';
import { House, Wrench } from 'lucide-react-native';
import { useState } from 'react';
import { Image, Linking, Text, View } from 'react-native';
import { viewport, height } from './map';

export function TrackingMap({ destination, location }: CustomerTracking) {
  const [width, setWidth] = useState(0);
  const [failed, setFailed] = useState<string>();
  const view = viewport(width, destination, location);
  return (
    <View
      className="overflow-hidden rounded-3xl bg-slate-200"
      style={{ height }}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
    >
      {width > 0 && (
        <>
          {view.tiles.map((tile) => (
            <Image
              key={tile.uri}
              source={{
                uri: tile.uri,
                headers: {
                  'User-Agent':
                    'HomeCare-SE405/1.0 (https://github.com/NguyenAnhTuM10/HomeCare_SE405)',
                },
              }}
              onError={() => setFailed(tile.uri)}
              style={{
                position: 'absolute',
                left: tile.left,
                top: tile.top,
                width: 256.5,
                height: 256.5,
              }}
            />
          ))}
          <View
            accessibilityLabel="Điểm hẹn"
            className="absolute items-center justify-center rounded-full bg-slate-900 border-2 border-white"
            style={{ ...view.home, width: 34, height: 34, marginLeft: -17, marginTop: -17 }}
          >
            <House color="white" size={17} />
          </View>
          {location && (
            <View
              accessibilityLabel="Kỹ thuật viên"
              className="absolute items-center justify-center rounded-full bg-emerald-600 border-2 border-white"
              style={{ ...view.tech, width: 30, height: 30, marginLeft: -15, marginTop: -15 }}
            >
              <Wrench color="white" size={16} />
            </View>
          )}
          {view.tiles.some((tile) => tile.uri === failed) && (
            <Text className="absolute top-2 left-2 bg-white px-2 text-xs">
              Không tải được một phần bản đồ
            </Text>
          )}
          <Text
            accessibilityRole="link"
            onPress={() => void Linking.openURL('https://www.openstreetmap.org/copyright')}
            className="absolute right-0 bottom-0 bg-white px-2 py-1 text-xs text-slate-700"
          >
            © OpenStreetMap contributors
          </Text>
        </>
      )}
    </View>
  );
}
