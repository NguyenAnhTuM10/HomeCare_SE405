import { Module } from '@nestjs/common';
import { StorageService } from './storage.service';

@Module({ providers: [StorageService], exports: [StorageService] })
export class StorageModule {}

export { StorageService } from './storage.service';
export { sanitizeJpeg } from './sanitize-jpeg';
