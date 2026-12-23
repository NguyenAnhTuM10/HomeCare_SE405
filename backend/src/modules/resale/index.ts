/**
 * Cổng công khai resale (spec §9): root module nạp API hoặc listener theo vai trò.
 * Module khác chỉ dùng service kiểm định qua cổng này.
 */
export { ResaleModule, ResaleWorkerModule } from './resale.module';
export { ResaleInspectionService } from './service/resale-inspection.service';
