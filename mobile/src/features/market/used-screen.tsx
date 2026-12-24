// Chi tiết đồ cũ: phiếu kiểm định hoặc nhãn "Người bán tự khai", "Mua mới từ", nhắn và trả giá, thêm vào giỏ.
// Không còn nút Gọi điện: hai bên trao đổi trong app, mua bằng giỏ để sàn giữ tiền.
import {
  HOME_CATEGORY_LABELS,
  isInspectedCategory,
  resaleMarketDetailSchema,
  type ResaleMarketDetail,
} from '@homecare/shared';
import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { z } from 'zod';

import { OfferForm } from '@/features/resale/chat/offer-form';
import { QuickMessage } from '@/features/resale/chat/quick-message';
import { InspectionReport, ListingFacts } from '@/features/resale/inspection-report';
import { postedLabel, placeLabel, marketGradeLabels } from '@/features/resale/market/market-state';
import { listingPhotoSource } from '@/features/resale/resale-api';
import { api, ApiError } from '@/lib/api-client';
import {
  Button,
  Card,
  ErrorState,
  LoadingState,
  Row,
  Screen,
  ScreenHeader,
  sound,
  T,
  Tag,
  useGoBack,
} from '@/ui';
import { useIsCreator } from '@/features/social/use-creator';
import { AuthImage } from '@/components/AuthImage';
import { acceptedOffers, addToCart } from '../orders/orders-api';
import { useAction } from '../orders/use-action';
import { CartButton, GoneItem, Similar } from './detail-parts';
import { getAlternatives, getItemCard } from './market-api';
import {
  availabilityLabel,
  commissionAmount,
  composeHref,
  itemHref,
  priceText,
  vnd,
} from './market-logic';
import { useResource } from './use-resource';

// Tin tự khai không có kết luận và phiếu kiểm định.
const detailSchema = resaleMarketDetailSchema.extend({
  grade: resaleMarketDetailSchema.shape.grade.nullable(),
  report: resaleMarketDetailSchema.shape.report.nullable(),
  title: z.string().optional(),
  condition: z.string().optional(),
});
type Detail = z.infer<typeof detailSchema>;

export default function UsedScreen({ id }: { id: string }) {
  const back = useGoBack('/customer/market');
  const load = useCallback(async () => {
    const ref = { kind: 'LISTING' as const, id };
    const listing = detailSchema.parse(await api('/resale/listings/' + encodeURIComponent(id)));
    const [card, offers] = await Promise.all([
      getItemCard(ref),
      acceptedOffers().catch(() => new Map<string, number>()),
    ]);
    return { listing, card, offer: offers.get(id) };
  }, [id]);
  const detail = useResource(load);
  if (detail.error instanceof ApiError && detail.error.status === 404)
    return <GoneItem itemRef={{ kind: 'LISTING', id }} onBack={back} />;
  if (!detail.data)
    return (
      <Screen header={<ScreenHeader title="Đồ cũ" onBack={back} />}>
        {detail.error ? (
          <ErrorState error={detail.error} onRetry={detail.reload} />
        ) : (
          <LoadingState label="Đang tải tin" />
        )}
      </Screen>
    );
  return <Body {...detail.data} back={back} />;
}

function Body({
  listing,
  card,
  offer,
  back,
}: {
  listing: Detail;
  card: Awaited<ReturnType<typeof getItemCard>>;
  offer?: number;
  back: () => void;
}) {
  const ref = { kind: 'LISTING' as const, id: listing.id };
  const loadAlternatives = useCallback(
    () => getAlternatives({ kind: 'LISTING', id: listing.id }),
    [listing.id],
  );
  const alternatives = useResource(loadAlternatives);
  const creator = useIsCreator();
  const [offering, setOffering] = useState(false);
  const [added, setAdded] = useState(0);
  const action = useAction();
  const price = offer ?? listing.askingPrice;
  const gone = availabilityLabel(card);
  const inspected = isInspectedCategory(listing.category);
  const title = listing.title ?? `${listing.brand} ${listing.model}`;
  const { report, grade } = listing;
  const buyNew = alternatives.data?.buyNew;

  return (
    <Screen
      header={<ScreenHeader title="Đồ cũ" onBack={back} right={<CartButton version={added} />} />}
      footer={
        listing.isMine ? (
          <Button
            label="Quản lý tin"
            onPress={() =>
              router.push({ pathname: '/customer/resale/[id]', params: { id: listing.id } })
            }
          />
        ) : (
          <>
            {action.error ? (
              <T kind="small" color="warning" accessibilityLiveRegion="polite">
                {action.error}
              </T>
            ) : null}
            <Row>
              {creator ? (
                <View style={{ flex: 1 }}>
                  <Button
                    label="Giới thiệu"
                    variant="secondary"
                    onPress={() => router.push(composeHref(ref))}
                  />
                </View>
              ) : null}
              <View style={{ flex: 1.35 }}>
                {added ? (
                  <Button
                    label="Mở giỏ hàng"
                    onPress={() => router.push('/customer/market/cart')}
                  />
                ) : (
                  <Button
                    label={gone ?? 'Thêm vào giỏ'}
                    disabled={!!gone}
                    loading={action.busy}
                    onPress={() =>
                      void action.run(async () => {
                        await addToCart({ ref, variantId: null, qty: 1, price });
                        sound('add');
                        setAdded(1);
                      })
                    }
                  />
                )}
              </View>
            </Row>
          </>
        )
      }
    >
      <Photos listing={listing} />
      <View style={{ gap: 4 }}>
        <T kind="title">{vnd(price)}</T>
        {offer ? (
          <T kind="small" color="success">
            Giá người bán đã đồng ý riêng với bạn. Giá đăng {vnd(listing.askingPrice)}.
          </T>
        ) : null}
        <T kind="heading">{title}</T>
        <Row style={{ flexWrap: 'wrap' }}>
          <Tag
            label={inspected && grade ? marketGradeLabels[grade] : 'Người bán tự khai'}
            tone={inspected ? 'success' : 'neutral'}
          />
          {gone ? <Tag label={gone} tone="warning" /> : null}
        </Row>
        <T kind="small" color="textSecondary">
          {[HOME_CATEGORY_LABELS[listing.category], placeLabel(listing)]
            .filter(Boolean)
            .join(' · ')}
          {` · Đăng ${postedLabel(listing.publishedAt)}`}
        </T>
        <T kind="small" color="textSecondary">
          Người bán {listing.seller.name}
        </T>
      </View>
      {buyNew ? (
        <Card tone="primarySoft">
          <T kind="bodyBold">Mua mới từ {priceText(buyNew.price, buyNew.priceMax)}</T>
          <Button
            label="Xem hàng mới cùng mẫu"
            variant="ghost"
            onPress={() => router.push(itemHref(buyNew.ref))}
          />
        </Card>
      ) : null}
      {!listing.isMine ? (
        <>
          <QuickMessage listingId={listing.id} />
          {offering ? (
            <OfferForm
              listingId={listing.id}
              askingPrice={listing.askingPrice}
              onSent={(threadId) => {
                setOffering(false);
                router.push({ pathname: '/customer/resale/chat/[id]', params: { id: threadId } });
              }}
              onCancel={() => setOffering(false)}
            />
          ) : (
            <Button label="Trả giá" variant="secondary" onPress={() => setOffering(true)} />
          )}
        </>
      ) : null}
      {report && grade ? (
        <>
          <InspectionReport
            inspection={{ grade, expiresAt: report.expiresAt, items: report.items }}
            repaired={report.repaired}
          />
          <T kind="small" color="textSecondary">
            Ngày kiểm{' '}
            {new Date(report.inspectedAt).toLocaleDateString('vi-VN', {
              timeZone: 'Asia/Ho_Chi_Minh',
            })}
            {report.serialTail ? ` · Serial kết thúc bằng ${report.serialTail}` : ''}
          </T>
        </>
      ) : (
        <Card>
          <T kind="bodyBold">Người bán tự khai</T>
          <T kind="small" color="textSecondary">
            Nhóm hàng này không qua kiểm định. HomeCare giữ tiền tới khi bạn nhận đúng hàng, bạn báo
            lỗi trong 3 ngày sau khi nhận.
          </T>
        </Card>
      )}
      <ListingFacts listing={listing as ResaleMarketDetail} />
      {creator && !listing.isMine ? (
        <T kind="small" color="textSecondary">
          Giới thiệu nhận 1%, khoảng {vnd(commissionAmount(price, 1))}.
        </T>
      ) : null}
      {!listing.isMine ? (
        <Button
          label="Báo cáo tin"
          variant="ghost"
          onPress={() =>
            router.push({ pathname: '/customer/resale/report/[id]', params: { id: listing.id } })
          }
        />
      ) : null}
      <Similar title="Món cùng loại" cards={alternatives.data?.similar ?? []} />
    </Screen>
  );
}

function Photos({ listing }: { listing: Detail }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {listing.photos.map((photo, index) => (
        <AuthImage
          key={photo}
          source={listingPhotoSource(listing.id, photo)}
          accessibilityLabel={`Ảnh món ${index + 1} trên ${listing.photos.length}`}
          style={{
            width: index === 0 ? '100%' : '31%',
            height: index === 0 ? 260 : 96,
            borderRadius: 24,
          }}
        />
      ))}
    </View>
  );
}
