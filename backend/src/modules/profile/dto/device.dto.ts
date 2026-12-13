import {
  deviceInputSchema,
  deviceUpdateSchema,
  reminderCreateSchema,
  reminderUpdateSchema,
} from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class DeviceInputDto extends createZodDto(deviceInputSchema) {}
export class DeviceUpdateDto extends createZodDto(deviceUpdateSchema) {}
export class ReminderCreateDto extends createZodDto(reminderCreateSchema) {}
export class ReminderUpdateDto extends createZodDto(reminderUpdateSchema) {}
