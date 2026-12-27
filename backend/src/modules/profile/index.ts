/**
 * Public API of the profile module. Other modules import ONLY from here (CLAUDE.md quy tắc 1):
 *   import { ProfileService } from '../profile';
 */
export { ProfileModule } from './profile.module';
export { ProfileWorkerModule } from './profile-worker.module';
export { ProfileService } from './service/profile.service';
export { ReverseAddressService } from './service/reverse-address.service';
export { nearestDistrict } from './domain/reverse-address';
export { MaintenanceReminderService } from './service/maintenance-reminder.service';
export type { DeviceFact, OwnedAddressSnapshot, ReminderFact } from './service/profile.service';
