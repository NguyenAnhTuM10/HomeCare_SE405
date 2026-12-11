import type { NotificationPreferences, NotificationTemplate } from '@homecare/shared';

/** Same values as the Prisma enum `NotificationChannel` */
export type DeliveryChannel = 'REALTIME' | 'PUSH' | 'EMAIL';

interface ChannelRule {
  /** Sent besides REALTIME, which every notification gets (it feeds the in-app list) */
  outbound: DeliveryChannel[];
  /** The profile switch that turns `outbound` off for this kind; none = always sent */
  preference?: keyof NotificationPreferences;
}

/** Spec section 4.2 */
const RULES: Record<NotificationTemplate, ChannelRule> = {
  'account.welcome': { outbound: ['EMAIL'] },
  'booking.status_changed': { outbound: ['PUSH'] },
  'booking.visit_reminder': { outbound: ['PUSH'], preference: 'visitReminder' },
  'booking.quote_proposed': { outbound: ['PUSH'], preference: 'quote' },
  'device.maintenance_due': { outbound: ['PUSH'], preference: 'maintenanceDue' },
};

/** The switch to read before sending this template, if any */
export const preferenceFor = (
  template: NotificationTemplate,
): keyof NotificationPreferences | undefined => RULES[template].preference;

/**
 * Channels to create deliveries for. A switched-off kind still reaches the in-app list (REALTIME)
 * but sends no push or email. `preferences` null = the user never changed them = all on.
 */
export function channelsFor(
  template: NotificationTemplate,
  preferences: NotificationPreferences | null,
): DeliveryChannel[] {
  const { outbound, preference } = RULES[template];
  const switchedOff = preference !== undefined && preferences?.[preference] === false;
  return switchedOff ? ['REALTIME'] : ['REALTIME', ...outbound];
}
