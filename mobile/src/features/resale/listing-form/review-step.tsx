/**
 * Bước 3 của form đăng đồ cũ: xem trước thẻ tin và thông tin như người mua sẽ thấy (spec mục 4.2).
 */
import type { ResaleListing } from '@homecare/shared';
import { Text } from 'react-native';
import { ListingFacts } from '../inspection-report';
import { resaleAmount, selfDeclared } from '../listing-state';
import { MarketCardView } from '../market/market-card';
import { toFields } from './form-logic';
import type { ListingFormState } from './use-listing-form';

export function ReviewStep({ form, listing }: { form: ListingFormState; listing?: ResaleListing }) {
  const fields = toFields(form.values);
  const cover = form.photos[0];
  // Sửa giấy tờ hay nhận dạng máy thì nhãn đối chiếu cũ không còn đúng.
  const papersSame =
    !!listing &&
    listing.category === fields.category &&
    listing.photoKeys.join() === form.photos.map((photo) => photo.key).join() &&
    listing.brand === fields.brand?.trim() &&
    listing.model === fields.model?.trim() &&
    listing.purchaseYear === (fields.purchaseYear ?? null) &&
    listing.warrantyUntil === (fields.warrantyUntil ?? null) &&
    listing.hasInvoice === fields.hasInvoice;

  return (
    <>
      <Text className="text-sm text-slate-600">Người mua sẽ thấy tin của bạn như sau.</Text>
      <MarketCardView
        source={cover}
        price={
          listing?.askingPrice
            ? resaleAmount(listing.askingPrice)
            : selfDeclared(fields)
              ? 'Đặt giá khi đăng'
              : 'Đặt giá sau khi máy đạt kiểm định'
        }
        name={fields.title ?? `${fields.brand ?? ''} ${fields.model ?? ''}`.trim()}
      />
      <ListingFacts
        listing={{
          category: fields.category!,
          purchaseYear: fields.purchaseYear ?? null,
          warrantyUntil: fields.warrantyUntil ?? null,
          hasInvoice: fields.hasInvoice,
          warrantyVerified: papersSame && listing.warrantyVerified,
          invoiceVerified: papersSame && listing.invoiceVerified,
          description: fields.description ?? null,
        }}
      />
      {!!fields.description && (
        <Text className="text-sm text-slate-600">
          Số điện thoại trong mô tả sẽ được ẩn với người mua.
        </Text>
      )}
    </>
  );
}
