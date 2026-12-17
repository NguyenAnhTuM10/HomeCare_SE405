import {
  deviceInputSchema,
  deviceUpdateSchema,
  reminderCreateSchema,
  reminderUpdateSchema,
  technicianDeviceCreateSchema,
  technicianDeviceUpdateSchema,
} from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class DeviceInputDto extends createZodDto(deviceInputSchema) {}
export class DeviceUpdateDto extends createZodDto(deviceUpdateSchema) {}
export class TechnicianDeviceCreateDto extends createZodDto(technicianDeviceCreateSchema) {}
export class TechnicianDeviceUpdateDto extends createZodDto(technicianDeviceUpdateSchema) {}
export class ReminderCreateDto extends createZodDto(reminderCreateSchema) {}
export class ReminderUpdateDto extends createZodDto(reminderUpdateSchema) {}
