/**
 * Layer module Cộng đồng (docs/specs/community.md): khai báo controller, service và repository.
 * Khung đợt 1: phần C thêm controller và provider vào đây.
 */
import { Module } from '@nestjs/common';
import { StorageModule } from '../../infra/storage';
import { UserDirectoryModule } from '../identity';

@Module({ imports: [StorageModule, UserDirectoryModule] })
export class CommunityModule {}
