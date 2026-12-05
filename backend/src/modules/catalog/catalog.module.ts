import { Module } from '@nestjs/common';
import { TechnicianModule } from '../technician';
import { CatalogController } from './catalog.controller';
import { CatalogRepository } from './catalog.repository';
import { CatalogService } from './catalog.service';
import { TechniciansController } from './technicians.controller';

@Module({
  imports: [TechnicianModule],
  controllers: [CatalogController, TechniciansController],
  providers: [CatalogRepository, CatalogService],
  exports: [CatalogService],
})
export class CatalogModule {}
