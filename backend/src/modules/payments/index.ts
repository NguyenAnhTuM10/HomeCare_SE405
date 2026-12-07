/**
 * Cửa công khai module payments HC-36/HC-105 cho AppModule và WorkerModule.
 * Chỉ xuất cấu hình Nest để repository và tích hợp sandbox vẫn thuộc nội bộ module.
 */
export { PaymentsModule, PaymentsWorkerModule } from './payments.module';
