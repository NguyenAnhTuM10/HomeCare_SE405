import type { ServiceView } from '@homecare/shared';
import { Package, Sparkles, Wrench } from 'lucide-react-native';
import { Text, View } from 'react-native';
import {
  BookingButton,
  BookingChip,
  BookingChoice,
  BookingLoading,
  BookingNotice,
  BookingPanel,
} from './booking-controls';
import { formatBookingAmount } from './booking-draft';
import type { useBookingFlow } from './use-booking-flow';

const domains = {
  CLEANING: { label: 'Vệ sinh', icon: Sparkles },
  REPAIR: { label: 'Sửa chữa', icon: Wrench },
} as const;
const domainChoices = ['CLEANING', 'REPAIR'] as const;

// Combo là dịch vụ bình thường trong danh mục, chỉ khác mã bắt đầu bằng "combo-" (backend catalog-data.ts).
const isCombo = ({ code }: ServiceView) => code.startsWith('combo-');

export function BookingServices({
  flow,
  locked,
}: {
  flow: ReturnType<typeof useBookingFlow>;
  locked: boolean;
}) {
  const { data, error } = flow.catalog;
  const domain = domains[flow.domain];
  const combos = flow.services.filter(isCombo);
  const singles = flow.services.filter((service) => !isCombo(service));

  const choice = (service: ServiceView) => (
    <BookingChoice
      key={service.id}
      title={service.title}
      detail={[
        service.description,
        service.responseLabel ?? `${service.durationMin} phút`,
        // Vệ sinh còn cộng dịch vụ thêm nên ghi "Từ"; sửa chữa và combo là giá đã chốt.
        service.domain === 'CLEANING' && !isCombo(service)
          ? `Từ ${formatBookingAmount(service.basePrice)}`
          : `Trọn gói ${formatBookingAmount(service.basePrice)}`,
        isCombo(service) ? service.demandLabel : undefined,
      ]
        .filter(Boolean)
        .join(' · ')}
      icon={isCombo(service) ? Package : domain.icon}
      selected={service.id === flow.service?.id}
      onPress={() => flow.actions.selectService(service.id)}
      disabled={locked}
    />
  );

  return (
    <BookingPanel title="Chọn dịch vụ" icon={domain.icon}>
      <View className="flex-row gap-2">
        {domainChoices.map((value) => (
          <BookingChip
            key={value}
            title={domains[value].label}
            selected={value === flow.domain}
            onPress={() => flow.actions.selectDomain(value)}
            disabled={locked}
          />
        ))}
      </View>
      {!data && !error && <BookingLoading label="Đang tải dịch vụ…" />}
      {!!error && (
        <>
          <BookingNotice message={error} error />
          <BookingButton
            label="Tải lại dịch vụ"
            variant="secondary"
            disabled={locked}
            onPress={flow.actions.retryCatalog}
          />
        </>
      )}
      {!!data && flow.services.length === 0 && (
        <BookingNotice message="Nhóm này chưa có dịch vụ." />
      )}
      {flow.domain === 'REPAIR' && singles.length > 0 && (
        <BookingNotice message="Giá cố định, đã gồm công sửa. Thợ không thu thêm khi tới nhà." />
      )}
      {combos.length > 0 && (
        <Text className="font-semibold text-slate-700">Combo, một thợ làm một lần</Text>
      )}
      {combos.map(choice)}
      {combos.length > 0 && <Text className="font-semibold text-slate-700">Dịch vụ lẻ</Text>}
      {singles.map(choice)}
      {!!flow.service && flow.domain === 'CLEANING' && !!data?.options.addOns.length && (
        <View className="gap-2">
          <Text className="font-semibold text-slate-700">Dịch vụ thêm</Text>
          {data.options.addOns.map(({ id, label, price }) => (
            <BookingChoice
              key={id}
              title={label}
              detail={formatBookingAmount(price)}
              selected={flow.addOnIds.includes(id)}
              onPress={() => flow.actions.toggleAddOn(id)}
              disabled={locked}
              multiple
            />
          ))}
        </View>
      )}
      {!!flow.service && flow.domain === 'REPAIR' && !!data && (
        <View className="gap-2">
          <Text className="font-semibold text-slate-700">Mức độ khẩn</Text>
          {data.repair.urgencyLevels.length === 0 && (
            <BookingNotice message="Hiện chưa thể chọn mức độ khẩn. Vui lòng thử lại sau." />
          )}
          {data.repair.urgencyLevels.map(({ id, label, fee, etaLabel }) => (
            <BookingChoice
              key={id}
              title={label}
              detail={`${etaLabel} · ${fee > 0 ? `+${formatBookingAmount(fee)}` : 'Không phụ phí'}`}
              selected={id === flow.urgencyId}
              onPress={() => flow.actions.selectUrgency(id)}
              disabled={locked}
            />
          ))}
        </View>
      )}
    </BookingPanel>
  );
}
