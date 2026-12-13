import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { FilesInterceptor } from '@nestjs/platform-express';
import { GrowthRecordsService } from './growth-records.service';
import type { QuickPrefs } from './widget-quick';

const IMAGE_FILTER = (
  _req: unknown,
  file: Express.Multer.File,
  cb: (err: Error | null, accept: boolean) => void,
) => {
  if (!/^image\//.test(file.mimetype)) {
    return cb(new Error('이미지 파일만 업로드할 수 있습니다.'), false);
  }
  cb(null, true);
};
const MAX_IMAGES = 5;
// 저장한 기기의 소켓 id. 그 기기에는 변경 알림을 다시 보내지 않는다.
const SOCKET_ID_HEADER = 'x-socket-id';

@Controller('growth-records')
@UseGuards(AuthGuard('jwt'))
export class GrowthRecordsController {
  constructor(private service: GrowthRecordsService) {}

  @Get('earliest')
  earliest(@Req() req, @Query('childId') childId: string) {
    return this.service.earliestDate(req.user.id, childId);
  }

  @Get('recent-amounts')
  recentAmounts(
    @Req() req,
    @Query('childId') childId: string,
    @Query('type') type: string,
  ) {
    return this.service.recentAmounts(req.user.id, childId, type);
  }

  @Get('widget-summary')
  widgetSummary(@Req() req, @Query('childId') childId?: string) {
    return this.service.widgetSummary(req.user.id, childId);
  }

  /** 홈 화면 위젯의 기록 버튼 */
  @Post('widget-quick')
  widgetQuick(
    @Req() req,
    @Body() body: { childId?: string; action?: string; prefs?: QuickPrefs },
  ) {
    return this.service.widgetQuickRecord(req.user.id, body);
  }

  @Get('range')
  range(
    @Req() req,
    @Query('childId') childId: string,
    @Query('from') from: string,
    @Query('to') to: string,
  ) {
    return this.service.findByRange(req.user.id, childId, from, to);
  }

  @Get()
  list(
    @Req() req,
    @Query('childId') childId: string,
    @Query('date') date: string,
  ) {
    return this.service.findByDate(req.user.id, childId, date);
  }

  @Post()
  @UseInterceptors(
    FilesInterceptor('images', MAX_IMAGES, { fileFilter: IMAGE_FILTER }),
  )
  create(
    @Req() req,
    @Body('childId') childId: string,
    @Body('type') type: string,
    @Body('startAt') startAt: string,
    @Body('endAt') endAt?: string,
    @Body('memo') memo?: string,
    @Body('data') data?: string,
    // 다른 앱에서 옮겨 오는 기록은 'import'. 직접 남긴 기록만 보석을 준다.
    @Body('source') source?: string,
    @Body('quickRecord') quickRecord?: string,
    @UploadedFiles() files?: Express.Multer.File[],
    @Headers(SOCKET_ID_HEADER) originSocketId?: string,
  ) {
    return this.service.create(
      req.user.id,
      { childId, type, startAt, endAt, memo, data },
      files,
      {
        reward: source !== 'import',
        quickRecord: source !== 'import' && quickRecord === 'true',
        notify: source !== 'import',
        originSocketId,
      },
    );
  }

  @Patch(':id')
  @UseInterceptors(
    FilesInterceptor('images', MAX_IMAGES, { fileFilter: IMAGE_FILTER }),
  )
  update(
    @Req() req,
    @Param('id') id: string,
    @Body('type') type?: string,
    @Body('startAt') startAt?: string,
    @Body('endAt') endAt?: string,
    @Body('memo') memo?: string,
    @Body('data') data?: string,
    @Body('keepImageUrls') keepImageUrls?: string,
    @UploadedFiles() files?: Express.Multer.File[],
    @Headers(SOCKET_ID_HEADER) originSocketId?: string,
  ) {
    return this.service.update(
      req.user.id,
      id,
      { type, startAt, endAt, memo, data },
      files,
      keepImageUrls,
      { originSocketId },
    );
  }

  @Delete(':id')
  remove(
    @Req() req,
    @Param('id') id: string,
    @Headers(SOCKET_ID_HEADER) originSocketId?: string,
  ) {
    return this.service.remove(req.user.id, id, { originSocketId });
  }
}
