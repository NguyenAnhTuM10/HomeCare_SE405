/** Layer HTTP: quản lý gian hàng, phân loại và ảnh theo quyền của người gọi. */
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CachedMedia } from '../../../common/http/cached-media.decorator';
import { createZodDto, ZodValidationPipe } from 'nestjs-zod';
import {
  createShopApplicationSchema,
  updateShopSchema,
  createShopProductSchema,
  updateShopProductSchema,
  setShopProductStatusSchema,
  addShopVariantSchema,
  updateShopVariantSchema,
  adjustShopStockSchema,
  adminShopsQuerySchema,
  decideShopApplicationSchema,
  suspendShopSchema,
} from '@homecare/shared';
import { Authenticated, CurrentUser, Roles, type AuthenticatedUser } from '../../identity';
import { SHOP_PHOTO_BYTES, ShopPhotoService } from '../service/shop-photo.service';
import { ShopProductService } from '../service/shop-product.service';
import { ShopService } from '../service/shop.service';

class ApplicationDto extends createZodDto(createShopApplicationSchema) {}
class ShopDto extends createZodDto(updateShopSchema) {}
class ProductDto extends createZodDto(createShopProductSchema) {}
class ProductEditDto extends createZodDto(updateShopProductSchema) {}
class ProductStatusDto extends createZodDto(setShopProductStatusSchema) {}
class VariantDto extends createZodDto(addShopVariantSchema) {}
class VariantEditDto extends createZodDto(updateShopVariantSchema) {}
class StockDto extends createZodDto(adjustShopStockSchema) {}
class AdminQueryDto extends createZodDto(adminShopsQuerySchema) {}
const DecisionDto = createZodDto(decideShopApplicationSchema);
class SuspendDto extends createZodDto(suspendShopSchema) {}
const uuid = new ParseUUIDPipe();

@Controller('shops')
export class ShopController {
  constructor(
    private readonly shops: ShopService,
    private readonly products: ShopProductService,
    private readonly photos: ShopPhotoService,
  ) {}

  @Post('photos')
  @Roles('CUSTOMER')
  @UseInterceptors(
    FileInterceptor('photo', { limits: { fileSize: SHOP_PHOTO_BYTES, files: 1, fields: 0 } }),
  )
  upload(@CurrentUser() user: AuthenticatedUser, @UploadedFile() file?: { buffer: Buffer }) {
    return this.photos.upload(user.id, file?.buffer);
  }

  @Get('media/:shopId/:photoId')
  @Authenticated()
  @CachedMedia()
  async media(
    @CurrentUser() user: AuthenticatedUser,
    @Param('shopId', uuid) shopId: string,
    @Param('photoId', uuid) photoId: string,
  ) {
    return new StreamableFile(await this.photos.read(shopId, photoId, user.id), {
      type: 'image/jpeg',
    });
  }

  @Post('applications')
  @Roles('CUSTOMER')
  submit(@CurrentUser() user: AuthenticatedUser, @Body() body: ApplicationDto) {
    return this.shops.submit(user.id, body);
  }

  @Get('my')
  @Roles('CUSTOMER')
  mine(@CurrentUser() user: AuthenticatedUser) {
    return this.shops.mine(user.id);
  }

  @Patch('my')
  @Roles('CUSTOMER')
  update(@CurrentUser() user: AuthenticatedUser, @Body() body: ShopDto) {
    return this.shops.update(user.id, body);
  }

  @Get('my/products')
  @Roles('CUSTOMER')
  mineProducts(@CurrentUser() user: AuthenticatedUser) {
    return this.products.mine(user.id);
  }

  @Post('my/products')
  @Roles('CUSTOMER')
  createProduct(@CurrentUser() user: AuthenticatedUser, @Body() body: ProductDto) {
    return this.products.create(user.id, body);
  }

  @Patch('my/products/:id')
  @Roles('CUSTOMER')
  updateProduct(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid) id: string,
    @Body() body: ProductEditDto,
  ) {
    return this.products.update(user.id, id, body);
  }

  @Patch('my/products/:id/status')
  @Roles('CUSTOMER')
  status(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid) id: string,
    @Body() body: ProductStatusDto,
  ) {
    return this.products.status(user.id, id, body);
  }

  @Post('my/products/:id/variants')
  @Roles('CUSTOMER')
  addVariant(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid) id: string,
    @Body() body: VariantDto,
  ) {
    return this.products.addVariant(user.id, id, body);
  }

  @Patch('my/products/:id/variants/:variantId')
  @Roles('CUSTOMER')
  updateVariant(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid) id: string,
    @Param('variantId', uuid) variantId: string,
    @Body() body: VariantEditDto,
  ) {
    return this.products.updateVariant(user.id, id, variantId, body);
  }

  @Post('my/products/:id/variants/:variantId/stock')
  @Roles('CUSTOMER')
  @HttpCode(200)
  adjust(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid) id: string,
    @Param('variantId', uuid) variantId: string,
    @Body() body: StockDto,
  ) {
    return this.products.adjust(user.id, id, variantId, body.delta);
  }

  @Get(':id')
  @Authenticated()
  get(@CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.shops.get(id, user.id);
  }

  @Get(':id/products')
  @Authenticated()
  list(@CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.products.list(id, user.id);
  }
}

@Controller('shop-products')
@Authenticated()
export class ShopProductController {
  constructor(private readonly products: ShopProductService) {}

  @Get(':id')
  detail(@CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.products.detail(id, user.id);
  }
}

@Controller('admin/shops')
@Roles('ADMIN')
export class AdminShopController {
  constructor(private readonly shops: ShopService) {}

  @Get('')
  list(@Query() query: AdminQueryDto) {
    return this.shops.adminList(query);
  }

  @Post('applications/:id/decision')
  @HttpCode(200)
  decide(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(DecisionDto)) body: InstanceType<typeof DecisionDto>,
  ) {
    return this.shops.decide(user.id, id, body);
  }

  @Post(':id/suspend')
  @HttpCode(204)
  suspend(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid) id: string,
    @Body() body: SuspendDto,
  ) {
    return this.shops.suspend(user.id, id, body);
  }
}
