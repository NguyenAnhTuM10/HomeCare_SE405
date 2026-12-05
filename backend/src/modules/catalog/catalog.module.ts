/**
 * Module wiring của catalog (HC-17, PR #37): khai báo controller, service, repository của module.
 * Chỉ `CatalogService` được export: module khác (quote HC-29, booking) gọi service, không đụng bảng catalog.
 */
import { Module } from '@nestjs/common';
import { CatalogController } from './controller/catalog.controller';
import { CatalogRepository } from './repository/catalog.repository';
import { CatalogService } from './service/catalog.service';

@Module({
  controllers: [CatalogController],
  providers: [CatalogRepository, CatalogService],
  // Export service (không export repository) để giữ ranh giới module: dữ liệu catalog chỉ lấy qua use case.
  exports: [CatalogService],
})
export class CatalogModule {}
