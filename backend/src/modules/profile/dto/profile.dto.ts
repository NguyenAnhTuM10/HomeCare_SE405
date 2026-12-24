import {
  addressInputSchema,
  profileUpdateSchema,
  reverseAddressQuerySchema,
} from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class ProfileUpdateDto extends createZodDto(profileUpdateSchema) {}
export class AddressInputDto extends createZodDto(addressInputSchema) {}
export class ReverseAddressQueryDto extends createZodDto(reverseAddressQuerySchema) {}
