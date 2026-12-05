/**
 * Public API of the catalog module. Other modules (e.g. the quote formula, HC-29) import ONLY from here:
 *   import { CatalogService } from '../catalog';
 */
export { CatalogModule } from './catalog.module';
export { CatalogService } from './catalog.service';
export type { PricingSettings } from './catalog.mapper';
