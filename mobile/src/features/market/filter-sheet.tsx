// Sheet lọc giá và sắp xếp của chợ. Giữ bản nháp; chỉ áp khi bấm "Xem kết quả".
import { MARKET_SORTS } from '@homecare/shared';
import { useState } from 'react';
import { View } from 'react-native';

import { useIsCreator } from '@/features/social/use-creator';
import { Button, ChoiceChips, Field, Sheet, T } from '@/ui';
import { priceRangeError, sortLabels, type MarketFilters } from './market-logic';

export function FilterSheet({
  open,
  filters,
  onClose,
  onApply,
}: {
  open: boolean;
  filters: MarketFilters;
  onClose: () => void;
  onApply: (next: MarketFilters) => void;
}) {
  return (
    <Sheet open={open} title="Lọc và sắp xếp" onClose={onClose}>
      {/* Sheet dựng lại mỗi lần mở nên bản nháp bắt đầu từ bộ lọc đang áp. */}
      {open ? <Draft filters={filters} onApply={onApply} /> : null}
    </Sheet>
  );
}

function Draft({
  filters,
  onApply,
}: {
  filters: MarketFilters;
  onApply: (next: MarketFilters) => void;
}) {
  const creator = useIsCreator();
  const [draft, setDraft] = useState(filters);
  const error = priceRangeError(draft.minPrice, draft.maxPrice);
  return (
    <View style={{ gap: 16 }}>
      <Field
        label="Giá từ (đ)"
        keyboardType="number-pad"
        value={draft.minPrice}
        onChangeText={(minPrice) => setDraft({ ...draft, minPrice: minPrice.trim() })}
      />
      <Field
        label="Giá đến (đ)"
        keyboardType="number-pad"
        value={draft.maxPrice}
        onChangeText={(maxPrice) => setDraft({ ...draft, maxPrice: maxPrice.trim() })}
        error={error || undefined}
      />
      <T kind="bodyBold">Sắp xếp</T>
      <ChoiceChips
        // "Hoa hồng cao" chỉ có nghĩa với người làm nội dung.
        options={[
          'FOR_YOU' as const,
          ...MARKET_SORTS.filter((sort) => creator || sort !== 'COMMISSION_DESC'),
        ]}
        value={draft.sort}
        onChange={(sort) => setDraft({ ...draft, sort })}
        format={(sort) => sortLabels[sort]}
      />
      <Button label="Xem kết quả" disabled={!!error} onPress={() => onApply(draft)} />
      <Button
        label="Bỏ lọc"
        variant="ghost"
        onPress={() => onApply({ ...draft, minPrice: '', maxPrice: '', sort: 'FOR_YOU' })}
      />
    </View>
  );
}
