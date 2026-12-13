import { Sparkles, Wrench } from 'lucide-react-native';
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

export function BookingServices({
  flow,
  locked,
}: {
  flow: ReturnType<typeof useBookingFlow>;
  locked: boolean;
}) {
  const { data, error } = flow.catalog;
  const domain = domains[flow.domain];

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
      {flow.services.map((service) => (
        <BookingChoice
          key={service.id}
          title={service.title}
          detail={[
            service.description,
            service.responseLabel ?? `${service.durationMin} phút`,
            service.domain === 'CLEANING'
              ? `Từ ${formatBookingAmount(service.basePrice)}`
              : undefined,
          ]
            .filter(Boolean)
            .join(' · ')}
          icon={domain.icon}
          selected={service.id === flow.service?.id}
          onPress={() => flow.actions.selectService(service.id)}
          disabled={locked}
        />
      ))}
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
              detail={`${etaLabel} · ${formatBookingAmount(fee)}`}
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
