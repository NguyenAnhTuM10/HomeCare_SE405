/**
 * Người đang giới thiệu một món của tôi: họ là ai, mang về bao nhiêu lượt bấm và đơn trong 30 ngày, tôi trả bao nhiêu
 * hoa hồng; xem bài của họ hoặc nhắn cho họ. Chỉ chủ món thấy phần này, người mua không thấy.
 */
import { AFFILIATE_DAYS, type ItemPromoter, type ItemRef } from '@homecare/shared';
import { router } from 'expo-router';
import { View } from 'react-native';

import { Avatar } from '@/features/social/avatar';
import { compactCount, money } from '@/features/social/social-logic';
import { listPromoters, openThread } from '@/features/social/social-api';
import { useLoad } from '@/lib/query';
import { Button, Card, Row, T } from '@/ui';
import { useAction } from '../orders/use-action';

export function PromotersCard({ item, commission }: { item: ItemRef; commission: number }) {
  const state = useLoad(`promoters:${item.kind}:${item.id}`, () => listPromoters(item));
  return (
    <Card>
      <T kind="heading">Người đang giới thiệu món này</T>
      <T kind="small" color="textSecondary">
        Chỉ bạn thấy phần này. Số liệu trong {AFFILIATE_DAYS} ngày qua.
      </T>
      {state.error ? (
        <>
          <T color="warning">Chưa tải được danh sách.</T>
          <Button label="Thử lại" variant="ghost" onPress={state.reload} />
        </>
      ) : !state.data ? (
        <T color="textSecondary">Đang tải…</T>
      ) : state.data.length === 0 ? (
        <T>
          {commission > 0
            ? 'Chưa có ai giới thiệu. Người làm nội dung có thể gắn món này vào bài của họ bất cứ lúc nào.'
            : 'Món này chưa đặt hoa hồng nên người làm nội dung chưa giới thiệu được.'}
        </T>
      ) : (
        state.data.map((promoter) => (
          <Promoter
            key={promoter.person.publicId}
            promoter={promoter}
            ownShop={item.kind === 'PRODUCT'}
          />
        ))
      )}
    </Card>
  );
}

/**
 * `ownShop`: đồ mới của gian hàng tôi. Khi đó tôi trả hoa hồng và nhắn được qua gian hàng; đồ cũ thì HomeCare trả từ phí
 * sàn (spec market mục 5) và hai người theo dõi nhau rồi nhắn như bạn bè.
 */
function Promoter({ promoter, ownShop }: { promoter: ItemPromoter; ownShop: boolean }) {
  const { person, post, postCount, clicks, orders, paid } = promoter;
  const action = useAction();
  const message = (postId: string) =>
    action.run(async () => {
      const { id } = await openThread({ postId });
      router.push({ pathname: '/customer/community/chat/[id]', params: { id } });
    });
  return (
    <View style={{ gap: 8, paddingTop: 4 }}>
      <Row>
        <Avatar name={person.name} path={person.avatarPath} />
        <View style={{ flex: 1 }}>
          <T kind="bodyBold">{person.name}</T>
          <T kind="small" color="textSecondary">
            {postCount ? `${postCount} bài · ` : 'Bài đã gỡ · '}
            {compactCount(clicks)} lượt bấm · {orders} đơn
          </T>
          <T kind="small" color={paid ? 'success' : 'textSecondary'}>
            {paid
              ? `${ownShop ? 'Bạn' : 'HomeCare'} đã trả họ ${money(paid)} hoa hồng`
              : orders
                ? 'Hoa hồng trả khi đơn hoàn tất'
                : 'Chưa có đơn qua người này'}
          </T>
        </View>
      </Row>
      <Row>
        <View style={{ flex: 1 }}>
          <Button
            label={post ? (post.isVideo ? 'Xem video' : 'Xem bài') : 'Xem trang'}
            variant="secondary"
            onPress={() =>
              post
                ? router.push({ pathname: '/customer/community/[id]', params: { id: post.id } })
                : router.push({
                    pathname: '/customer/community/u/[publicId]',
                    params: { publicId: person.publicId },
                  })
            }
          />
        </View>
        {ownShop && post ? (
          <View style={{ flex: 1 }}>
            <Button
              label="Nhắn tin"
              variant="secondary"
              loading={action.busy}
              onPress={() => void message(post.id)}
            />
          </View>
        ) : null}
      </Row>
      {action.error ? <T color="warning">{action.error}</T> : null}
    </View>
  );
}
