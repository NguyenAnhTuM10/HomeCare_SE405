/**
 * Tab Tài khoản: tài khoản đang dùng và gian hàng của nó, rồi các lối vào gom theo việc: bán hàng, mua sắm và
 * cộng đồng, dịch vụ tại nhà, cài đặt và hỗ trợ. Trang cá nhân người khác thấy thì nằm ở Cộng đồng.
 */
import { router } from 'expo-router';
import {
  CalendarDays,
  ClipboardList,
  CreditCard,
  Headset,
  MapPin,
  Megaphone,
  Package,
  Store,
  User,
  UserRound,
  Wallet,
  Wrench,
} from 'lucide-react-native';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { useAuth } from '@/auth/auth-context';
import { HotlineCard } from '@/components/HotlineCard';
import { SignOutCard } from '@/components/SignOutCard';
import { BiometricCard } from '@/features/auth/biometric-card';
import { ChangePasswordCard } from '@/features/auth/change-password';
import { DemoPlaceCard } from '@/features/demo/demo-place-card';
import { NotificationPreferencesCard } from '@/features/notifications/preferences-card';
import { sellerLine, useSeller } from '@/features/shop/use-seller';
import { Avatar } from '@/features/social/avatar';
import { getMe } from '@/features/social/social-api';
import { compactCount } from '@/features/social/social-logic';
import { useLoad } from '@/lib/query';
import { Button, Card, LinkRow, Row, Screen, ScreenHeader, T, Tag } from '@/ui';
import { useProfile } from './use-profile';

export default function CustomerProfileScreen() {
  const { user } = useAuth();
  const { profile: current, error, reload } = useProfile(user?.id);
  const me = useLoad('me', getMe);
  const seller = useSeller();
  const { shop } = seller;
  const name = current?.name ?? user?.fullName ?? 'Khách hàng';
  const waiting = sellerLine(seller);

  return (
    <Screen header={<ScreenHeader title="Tài khoản" />}>
      <Card>
        <Row>
          <Avatar name={name} path={me.data?.avatarPath ?? null} size={68} />
          <View style={{ flex: 1, gap: 2 }}>
            <T kind="heading">{name}</T>
            <T kind="small" color="textSecondary" numberOfLines={1}>
              {(current ? current.email : user?.email) ?? 'Chưa cập nhật email'}
            </T>
            <T kind="small" color="textSecondary">
              {current?.phone ?? 'Chưa cập nhật số điện thoại'}
            </T>
          </View>
        </Row>
        {shop ? (
          <Row>
            <Tag label={`Chủ gian hàng ${shop.name}`} tone="success" />
          </Row>
        ) : null}
      </Card>
      {error ? (
        <Card tone="warningSoft">
          <T color="warning">{error}</T>
          <Button label="Thử lại" variant="secondary" onPress={reload} />
        </Card>
      ) : null}

      <Group title="Bán hàng">
        <LinkRow
          icon={Store}
          title={shop ? `Gian hàng ${shop.name}` : 'Bán hàng'}
          line={waiting ?? (shop ? 'Đơn, sản phẩm, đồ cũ và tiền bán' : 'Bán đồ cũ, mở gian hàng')}
          count={seller.todo + seller.unread}
          last
          onPress={() => router.push('/customer/market/selling')}
        />
      </Group>
      <Group title="Mua sắm và cộng đồng">
        {me.data ? (
          <LinkRow
            icon={UserRound}
            title="Trang cá nhân"
            line={`Trên Cộng đồng bạn là ${me.data.name}, ${compactCount(me.data.followerCount)} người theo dõi`}
            onPress={() =>
              router.push({
                pathname: '/customer/community/u/[publicId]',
                params: { publicId: me.data!.publicId },
              })
            }
          />
        ) : null}
        <LinkRow
          icon={Package}
          title="Đơn mua"
          onPress={() => router.push('/customer/market/orders')}
        />
        <LinkRow
          icon={Wallet}
          title="Ví"
          line="Tiền bán, hoa hồng, tiền hoàn và rút tiền"
          onPress={() => router.push('/customer/community/wallet')}
        />
        <LinkRow
          icon={Megaphone}
          title="Tiếp thị liên kết"
          line="Dành cho người làm nội dung"
          last
          onPress={() => router.push('/customer/community/affiliate')}
        />
      </Group>
      <Group title="Dịch vụ tại nhà">
        <LinkRow
          icon={CalendarDays}
          title="Lịch sử dịch vụ"
          onPress={() => router.navigate('/customer/schedule')}
        />
        <LinkRow
          icon={CreditCard}
          title="Thanh toán"
          onPress={() => router.navigate('/customer/payment')}
        />
        <LinkRow
          icon={Wrench}
          title="Vật dụng đã đăng ký"
          onPress={() => router.push('/devices')}
        />
        <LinkRow
          icon={MapPin}
          title="Địa chỉ sử dụng dịch vụ"
          line={current?.address}
          last
          onPress={() => router.push('/customer/address-book')}
        />
      </Group>
      <Group title="Cài đặt và hỗ trợ">
        <LinkRow
          icon={User}
          title="Thông tin cá nhân"
          onPress={() => router.push('/customer/personal-info')}
        />
        <LinkRow
          icon={Headset}
          title="Chat hỗ trợ"
          onPress={() =>
            router.push({ pathname: '/customer/support-chat', params: { bookingId: '' } })
          }
        />
        <LinkRow
          icon={ClipboardList}
          title="Khiếu nại của tôi"
          last
          onPress={() => router.push('/customer/disputes')}
        />
      </Group>
      <DemoPlaceCard />
      <NotificationPreferencesCard />
      <BiometricCard />
      <ChangePasswordCard />
      <HotlineCard />
      <SignOutCard />
    </Screen>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={{ gap: 8 }}>
      <T kind="heading" accessibilityRole="header">
        {title}
      </T>
      <Card>{children}</Card>
    </View>
  );
}
