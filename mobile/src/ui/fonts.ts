// Bộ giao diện Sương sớm: nạp Baloo 2 và Nunito; layout gốc giữ màn chờ tới khi xong.
import { Baloo2_700Bold } from '@expo-google-fonts/baloo-2/700Bold';
import { Baloo2_800ExtraBold } from '@expo-google-fonts/baloo-2/800ExtraBold';
import { Nunito_500Medium } from '@expo-google-fonts/nunito/500Medium';
import { Nunito_800ExtraBold } from '@expo-google-fonts/nunito/800ExtraBold';
import { Nunito_900Black } from '@expo-google-fonts/nunito/900Black';
import { useFonts } from 'expo-font';

/** true khi font đã nạp (hoặc nạp lỗi: dùng font hệ thống còn hơn kẹt màn chờ). */
export function useAppFonts(): boolean {
  const [loaded, error] = useFonts({
    Baloo2_700Bold,
    Baloo2_800ExtraBold,
    Nunito_500Medium,
    Nunito_800ExtraBold,
    Nunito_900Black,
  });
  return loaded || Boolean(error);
}
