/**
 * Cửa công khai module customer-debts (HC-106): booking và payments chỉ được import từ file này.
 * Module này KHÔNG import booking hay payments, nhờ vậy đồ thị phụ thuộc không có vòng.
 */
export { CustomerDebtsModule } from './customer-debts.module';
export { CustomerDebtService, type NewUnpaidServiceDebt } from './service/customer-debt.service';
