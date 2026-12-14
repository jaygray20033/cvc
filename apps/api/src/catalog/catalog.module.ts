import { Module } from '@nestjs/common';

import { SearchModule } from '../search/search.module';
import { AdminProductsController } from './admin-products.controller';
import { CatalogBackfillController } from './catalog-backfill.controller';
import { CatalogReviewController } from './catalog-review.controller';
import {
  CatalogTranslationTask,
  CatalogTranslator,
  StubCatalogTranslator,
} from './catalog-translation-task';
import { CatalogTranslationsService } from './catalog-translations.service';
import { ProductsService } from './products.service';
import { PublicCatalogController } from './public-catalog.controller';
import { PublicCatalogService } from './public-catalog.service';

// Catalog module (P4A.1): admin product CRUD + public catalog + sourcing
// cases. SearchModule is not global, so it is imported for SearchService.
@Module({
  imports: [SearchModule],
  controllers: [
    AdminProductsController,
    PublicCatalogController,
    CatalogBackfillController,
    CatalogReviewController,
  ],
  providers: [
    ProductsService,
    PublicCatalogService,
    CatalogTranslationsService,
    CatalogTranslationTask,
    { provide: CatalogTranslator, useClass: StubCatalogTranslator },
  ],
  exports: [PublicCatalogService, CatalogTranslationsService, CatalogTranslationTask],
})
export class CatalogModule {}
