import { Role } from '@cvc/shared';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { AdminGroups } from '../common/decorators/admin-groups.decorator';
import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { PresignFileDto } from './files.dto';
import { FilesService } from './files.service';

@ApiTags('files')
@Controller('files')
export class FilesController {
  constructor(private readonly files: FilesService) {}

  @Roles()
  @Post('presign')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Lấy URL upload có hạn (presigned PUT) + fileId. Báo giá nội bộ cn_quote nhận PDF, Excel và ảnh.',
  })
  presign(
    @CurrentUser() user: AccessPayload,
    @Body(new ZodValidationPipe(PresignFileDto.schema)) dto: PresignFileDto,
  ) {
    return this.files.presign(user, dto);
  }

  @Public()
  @Get('public/:id')
  @ApiOperation({
    summary: 'Phục vụ ảnh công khai trong cvc-public (chặn tuyệt đối cvc-private)',
  })
  async servePublicOriginal(@Param('id') id: string, @Res() res: Response) {
    const out = await this.files.servePublicFile(id, 'original');
    res.setHeader('Content-Type', out.contentType);
    res.setHeader('Cache-Control', out.cacheControl);
    res.setHeader('ETag', out.etag);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(out.body);
  }

  @Public()
  @Get('public/:id/:variant')
  @ApiOperation({
    summary: 'Phục vụ biến thể ảnh công khai (thumb | sm.webp | sm.avif | md.* | lg.*)',
  })
  async servePublicVariant(
    @Param('id') id: string,
    @Param('variant') variant: string,
    @Res() res: Response,
  ) {
    const out = await this.files.servePublicFile(id, variant);
    res.setHeader('Content-Type', out.contentType);
    res.setHeader('Cache-Control', out.cacheControl);
    res.setHeader('ETag', out.etag);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(out.body);
  }

  @Roles()
  @Post(':id/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Xác nhận đã upload; kiểm tra MIME thật + bắt đầu quét virus' })
  confirm(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.files.confirm(user, id);
  }

  @Roles()
  @Get(':id')
  @ApiOperation({ summary: 'Metadata tệp (chủ sở hữu hoặc admin)' })
  meta(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.files.getMeta(user, id);
  }

  @Roles()
  @Get(':id/download')
  @ApiOperation({ summary: 'Link tải có hạn (chỉ khi tệp READY + CLEAN)' })
  download(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.files.download(user, id);
  }
}

@ApiTags('admin')
@Roles(Role.Admin)
@AdminGroups('admin_super')
@Controller('admin/storage')
export class StorageAdminController {
  constructor(private readonly files: FilesService) {}

  @Get('status')
  @ApiOperation({ summary: 'Trạng thái bucket công khai/riêng tư và vòng đời tệp (P5.23)' })
  status() {
    return this.files.getStorageStatus();
  }

  @Post('cleanup-stale')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Dọn ngay các tệp UPLOADING bị bỏ dở quá hạn (P5.23)' })
  cleanupStale() {
    return this.files.cleanupStaleUploads();
  }
}
