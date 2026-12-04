import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { RoomsService, parseCell, parseCellOrNull } from './rooms.service';
import { InventoryService } from './inventory.service';

// 저장한 기기의 소켓 id. 그 기기에는 변경 알림을 다시 보내지 않는다.
const SOCKET_ID_HEADER = 'x-socket-id';

@Controller('rooms')
@UseGuards(AuthGuard('jwt'))
export class RoomsController {
  constructor(
    private service: RoomsService,
    private inventory: InventoryService,
  ) {}

  /** 보유 목록과 재화 잔액. 꾸미기 시트가 '살 수 있는지'를 판단하는 근거다. */
  @Get('inventory/:childId')
  inventoryOf(@Req() req, @Param('childId') childId: string) {
    return this.inventory.find(req.user.id, childId);
  }

  /** 충전 상품 목록. 잔액이 모자랄 때 '충전하기'가 쓴다. */
  @Get('coin-packs')
  coinPacks() {
    return this.inventory.coinPacks();
  }

  /**
   * 보석 충전 내역. 보석함의 '구매 내역' 탭. 결제로 받은 보석만 준다.
   */
  @Get('coin-history/charges/:childId')
  chargeHistory(
    @Req() req,
    @Param('childId') childId: string,
    @Query('take') take?: string,
    @Query('skip') skip?: string,
  ) {
    return this.inventory.chargeHistory(
      req.user.id,
      childId,
      Math.min(Number(take) || 20, 100),
      Number(skip) || 0,
    );
  }

  /** 보석 사용 내역. 보석함의 '사용 내역' 탭. */
  @Get('coin-history/spends/:childId')
  spendHistory(
    @Req() req,
    @Param('childId') childId: string,
    @Query('take') take?: string,
    @Query('skip') skip?: string,
  ) {
    return this.inventory.spendHistory(
      req.user.id,
      childId,
      Math.min(Number(take) || 20, 100),
      Number(skip) || 0,
    );
  }

  /** 꾸미기에서 놓은 유료 아이템을 한 번에 산다. 전부 사거나 하나도 안 산다. */
  @Post('purchase')
  purchaseMany(@Req() req, @Body() body: any) {
    return this.inventory.purchaseMany(
      req.user.id,
      String(body?.childId ?? ''),
      Array.isArray(body?.itemIds) ? body.itemIds : [],
    );
  }

  @Post('purchase/:itemId')
  purchase(
    @Req() req,
    @Param('itemId') itemId: string,
    @Query('childId') childId: string,
  ) {
    return this.inventory.purchase(req.user.id, childId, itemId);
  }

  /** cellX·cellY 로 가족의 방(셀) 하나를 고른다. 없으면 메인 방이다. */
  @Get(':childId')
  find(
    @Req() req,
    @Param('childId') childId: string,
    @Query('cellX') cellX?: string,
    @Query('cellY') cellY?: string,
  ) {
    return this.service.find(
      req.user.id,
      childId,
      parseCellOrNull(cellX, cellY),
    );
  }

  /** 메인 방을 바꾼다 — 아이들이 지내고 먼저 보이는 방. */
  @Put(':childId/main')
  setMain(
    @Req() req,
    @Param('childId') childId: string,
    @Body() body: any,
    @Headers(SOCKET_ID_HEADER) originSocketId?: string,
  ) {
    return this.service.setMain(
      req.user.id,
      childId,
      parseCell(body?.cellX ?? 0, body?.cellY ?? 0),
      originSocketId,
    );
  }

  /** 이미 있는 방 옆에 빈 방(셀)을 하나 붙인다. 새 방의 GET 응답을 돌려준다. */
  @Post(':childId/cells')
  addCell(
    @Req() req,
    @Param('childId') childId: string,
    @Body() body: any,
    @Headers(SOCKET_ID_HEADER) originSocketId?: string,
  ) {
    return this.service.addCell(
      req.user.id,
      childId,
      parseCell(body?.cellX ?? 0, body?.cellY ?? 0),
      originSocketId,
    );
  }

  /** 방 전체를 한 번에 덮어쓴다. 부분 수정은 받지 않는다 — 겹침 검사 때문. */
  @Put(':childId')
  replace(
    @Req() req,
    @Param('childId') childId: string,
    @Body() body: any,
    @Headers(SOCKET_ID_HEADER) originSocketId?: string,
  ) {
    return this.service.replaceLayout(
      req.user.id,
      childId,
      {
        cell: parseCell(body?.cellX, body?.cellY),
        version: Number(body?.version ?? 0),
        wallpaperItemId: body?.wallpaperItemId ?? null,
        flooringItemId: body?.flooringItemId ?? null,
        placements: Array.isArray(body?.placements) ? body.placements : [],
      },
      originSocketId,
    );
  }
}
