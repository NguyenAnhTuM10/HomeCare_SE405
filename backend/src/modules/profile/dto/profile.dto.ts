import { addressInputSchema, profileUpdateSchema } from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class ProfileUpdateDto extends createZodDto(profileUpdateSchema) {}
export class AddressInputDto extends createZodDto(addressInputSchema) {}
