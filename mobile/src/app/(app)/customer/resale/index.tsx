/**
 * Đường dẫn đồ cũ cũ (Tổng quan, liên kết đã lưu): nay là tab Chợ lọc "Đồ cũ".
 */
import { Redirect } from 'expo-router';

export default function ResaleRoute() {
  return <Redirect href={{ pathname: '/customer/market', params: { condition: 'USED' } }} />;
}
