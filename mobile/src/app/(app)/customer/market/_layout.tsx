// Route tab Chợ: các màn con (chi tiết, gian hàng, giỏ, đơn, bán hàng) xếp chồng trên trang chợ.
import { Stack } from 'expo-router';

export const unstable_settings = { anchor: 'index' };

export default function MarketLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}
