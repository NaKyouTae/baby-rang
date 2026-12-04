import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ChildrenService } from '../children/children.service';
import { RealtimeService } from '../realtime/realtime.service';

/**
 * 방(12칸) 좌우 밖으로 받는 칸 수. 쿼터뷰 방은 칸 좌표 −6 ~ 18 을 차지하고 끝에 붙인 가구 그림은 조금 더 나간다.
 * 앱 tiles.ts 의 PLACE_MARGIN_X 와 같은 값이다.
 */
const PLACE_MARGIN_X = 10;
/** 가로 타일 하한·상한. 방 왼쪽 끝이 0 이라 왼쪽 밖은 음수다. */
const MIN_TILE_X = -PLACE_MARGIN_X;
const MAX_TILE_X = 12 + PLACE_MARGIN_X;
/** 세로도 기기마다 보이는 높이가 달라 저장만 허용하는 상한을 둔다. 앱 tiles.ts 의 PLACE_MAX_ROWS 와 같다. */
const MAX_TILE_Y = 60;

/** 자리가 고정된 분류. 배치가 아니라 방의 속성이라 좌표를 받지 않는다. */
const FIXED_CATEGORIES = new Set(['WALLPAPER', 'FLOORING']);

/** 사용자가 고르는 크기 배율 상한. 정수만 받는다 — 픽셀이 고르게 늘어나야 한다. */
const MAX_SCALE = 3;

/** 방(셀) 하나를 붙이는 값(보석). 앱 HomeClient 의 ROOM_PRICE 와 같다. 첫 방은 무료다. */
export const ROOM_PRICE = 100;

/** 가족이 가질 수 있는 방(셀) 수와, 첫 방 (0, 0) 에서 벗어날 수 있는 셀 거리 */
const MAX_CELLS = 9;
const MAX_CELL_COORD = 4;

export type Cell = { x: number; y: number };
const HOME_CELL: Cell = { x: 0, y: 0 };

/** 육각 격자의 여섯 이웃(축 좌표). 앱 isoRoom.ts 의 HEX_NEIGHBORS 와 같다. */
const HEX_NEIGHBORS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, -1],
  [-1, 1],
];
const touches = (a: Cell, b: Cell) =>
  HEX_NEIGHBORS.some(([dx, dy]) => a.x + dx === b.x && a.y + dy === b.y);

/** 요청에서 받은 셀 좌표. 없으면 null — 부르는 쪽이 정한다(읽기는 메인 방, 저장은 첫 방). */
export function parseCellOrNull(x: unknown, y: unknown): Cell | null {
  if (x == null && y == null) return null;
  return parseCell(x, y);
}

/** 요청에서 받은 셀 좌표. 없으면 첫 방이다(셀이 생기기 전 앱은 셀을 보내지 않는다). */
export function parseCell(x: unknown, y: unknown): Cell {
  if (x == null && y == null) return HOME_CELL;
  const cx = Number(x ?? 0);
  const cy = Number(y ?? 0);
  if (
    !Number.isInteger(cx) ||
    !Number.isInteger(cy) ||
    Math.abs(cx) > MAX_CELL_COORD ||
    Math.abs(cy) > MAX_CELL_COORD
  ) {
    throw new BadRequestException('방 자리가 올바르지 않습니다.');
  }
  return { x: cx, y: cy };
}

type PlacementInput = {
  itemId: string;
  tileX: number;
  tileY: number;
  flipX?: boolean;
  /** 정면 / 옆모습 / 뒷모습. 옆·뒷모습은 아이템에 그 그림이 있을 때만. */
  facing?: 'FRONT' | 'SIDE' | 'BACK';
  scale?: number;
  zOffset?: number;
};

@Injectable()
export class RoomsService {
  private readonly logger = new Logger(RoomsService.name);

  constructor(
    private prisma: PrismaService,
    private children: ChildrenService,
    @Optional() private realtime?: RealtimeService,
  ) {}

  /**
   * 방은 가족(그룹)마다 하나다. 앱은 고른 아이로 부르므로 그 아이의 그룹 방을 찾는다.
   * 접근 권한 검사도 같이 한다.
   */
  async groupOf(userId: string, childId: string) {
    await this.children.assertAccess(userId, childId);
    const child = await this.prisma.child.findUnique({
      where: { id: childId },
      select: { groupId: true },
    });
    if (!child) throw new NotFoundException('아이를 찾을 수 없습니다.');
    return child.groupId;
  }

  /** 셀을 고르지 않으면 메인 방이다. */
  async find(userId: string, childId: string, cell: Cell | null = null) {
    return this.roomOf(await this.groupOf(userId, childId), cell);
  }

  /**
   * 가족의 방(셀) 목록 — 벽지·바닥·가구까지. 앱이 지금 보는 방 둘레에 다른 방을 꾸민 그대로 그린다.
   * 첫 방은 꾸미기 전이라 행이 없어도 늘 있는 것으로 친다. 메인으로 표시된 방이 없으면 첫 방이 메인이다.
   */
  async cellsOf(groupId: string) {
    const rows = await this.prisma.room.findMany({
      where: { groupId },
      orderBy: [{ cellY: 'asc' }, { cellX: 'asc' }],
      include: {
        wallpaper: true,
        flooring: true,
        placements: {
          include: { item: true },
          orderBy: [{ zOffset: 'asc' }, { createdAt: 'asc' }],
        },
      },
    });
    const cells = rows.map((r) => ({
      id: r.id,
      cellX: r.cellX,
      cellY: r.cellY,
      isMain: r.isMain,
      wallpaper: r.wallpaper,
      flooring: r.flooring,
      placements: r.placements,
    }));
    if (!cells.some((c) => c.cellX === 0 && c.cellY === 0)) {
      cells.unshift({
        id: '',
        cellX: 0,
        cellY: 0,
        isMain: false,
        wallpaper: null,
        flooring: null,
        placements: [],
      });
    }
    if (!cells.some((c) => c.isMain)) {
      cells.find((c) => c.cellX === 0 && c.cellY === 0)!.isMain = true;
    }
    return cells;
  }

  /**
   * GET 응답과 같은 모양. 저장 알림('room' 이벤트)에도 그대로 실어 보낸다.
   * cell 은 그 셀의 방, cells 는 가족의 모든 방(벽지·바닥만)이다.
   */
  async roomOf(groupId: string, at: Cell | null = null) {
    const cells = await this.cellsOf(groupId);
    const main = cells.find((c) => c.isMain)!;
    const cell = at ?? { x: main.cellX, y: main.cellY };
    const room = await this.prisma.room.findUnique({
      where: {
        groupId_cellX_cellY: { groupId, cellX: cell.x, cellY: cell.y },
      },
      include: {
        // 놓은 순서 = 겹침 순서. 앱이 저장할 때 배열 위치를 zOffset 에 담는다.
        placements: {
          include: { item: true },
          orderBy: [{ zOffset: 'asc' }, { createdAt: 'asc' }],
        },
        wallpaper: true,
        flooring: true,
      },
    });
    // 아직 꾸민 적이 없으면 빈 방을 돌려준다. 여기서 행을 만들 이유는 없다.
    if (!room) return { room: null, placements: [], version: 0, cell, cells };
    return {
      cell,
      cells,
      room: {
        id: room.id,
        wallpaper: room.wallpaper,
        flooring: room.flooring,
      },
      placements: room.placements,
      version: room.version,
    };
  }

  /**
   * 방 전체를 한 번에 덮어쓴다.
   *
   * 가구 하나씩 PATCH 하지 않고 통째로 받는다. 부분 수정은 순서가 꼬이기 쉽고,
   * 공동 양육자가 동시에 편집하는 경우도 version 하나로 막을 수 있다.
   */
  async replaceLayout(
    userId: string,
    childId: string,
    input: {
      cell?: Cell;
      version: number;
      wallpaperItemId?: string | null;
      flooringItemId?: string | null;
      placements: PlacementInput[];
    },
    originSocketId?: string,
  ) {
    const groupId = await this.groupOf(userId, childId);
    const cell = input.cell ?? HOME_CELL;

    const slotIds = [input.wallpaperItemId, input.flooringItemId].filter(
      (id): id is string => !!id,
    );
    const items = await this.prisma.roomItem.findMany({
      where: {
        id: {
          in: [
            ...new Set([...input.placements.map((p) => p.itemId), ...slotIds]),
          ],
        },
      },
    });
    const byId = new Map(items.map((i) => [i.id, i]));
    for (const id of slotIds) {
      if (!byId.has(id))
        throw new BadRequestException('등록되지 않은 아이템이 있습니다.');
    }

    for (const p of input.placements) {
      const item = byId.get(p.itemId);
      if (!item)
        throw new BadRequestException('등록되지 않은 아이템이 있습니다.');
      if (FIXED_CATEGORIES.has(item.category)) {
        throw new BadRequestException(
          `'${item.name}' 은 자리가 고정된 분류라 놓는 게 아니라 바꾸는 것입니다.`,
        );
      }

      const scale = p.scale ?? 1;
      if (!Number.isInteger(scale) || scale < 1 || scale > MAX_SCALE) {
        throw new BadRequestException(
          `'${item.name}' 의 크기는 1~${MAX_SCALE}배만 고를 수 있습니다.`,
        );
      }
      // 좌표는 1px(1/16칸) 단위까지만 받는다 — 픽셀이 쪼개지지 않게.
      // 쿼터뷰 방의 격자(칸 가로 20px)는 반 칸(8px)과 맞지 않아 1px 단위로 떨어진다.
      if (!Number.isInteger(p.tileX * 16) || !Number.isInteger(p.tileY * 16)) {
        throw new BadRequestException(
          `'${item.name}' 의 자리는 1px 단위여야 합니다.`,
        );
      }
      const side = p.facing === 'SIDE';
      if (side && !item.sideImageUrl) {
        throw new BadRequestException(
          `'${item.name}' 은 옆모습이 없어 옆으로 놓을 수 없습니다.`,
        );
      }
      if (p.facing === 'BACK' && !item.backImageUrl) {
        throw new BadRequestException(
          `'${item.name}' 은 뒷모습이 없어 뒤로 놓을 수 없습니다.`,
        );
      }
      // 옆모습은 칸 수가 따로 있다. 정해 두지 않았으면 정면 칸 수를 가로·세로 바꿔 쓴다.
      const w = side ? (item.sideTileW ?? item.tileH) : item.tileW;
      const h = side ? (item.sideTileH ?? item.tileW) : item.tileH;
      if (p.tileX < MIN_TILE_X || p.tileX + w * scale > MAX_TILE_X) {
        throw new BadRequestException(`'${item.name}' 이 방 밖으로 나갑니다.`);
      }
      if (p.tileY < 0 || p.tileY + h * scale > MAX_TILE_Y) {
        throw new BadRequestException(
          `'${item.name}' 을 놓을 수 없는 자리입니다.`,
        );
      }

      // 겹침은 막지 않는다. 가구를 포개 놓는 건 꾸미는 사람의 선택이고,
      // 칸 단위로 밀어내면 오히려 사이가 크게 벌어진다.
    }

    const existing = await this.prisma.room.findUnique({
      where: {
        groupId_cellX_cellY: { groupId, cellX: cell.x, cellY: cell.y },
      },
      include: { placements: { select: { itemId: true } } },
    });
    // 첫 방 말고는 '방 추가'로 먼저 만들어 둔 셀에만 저장한다 — 아무 자리에나 방이 생기지 않게
    if (!existing && (cell.x !== 0 || cell.y !== 0)) {
      throw new NotFoundException('없는 방입니다. 방을 먼저 추가해 주세요.');
    }
    if (existing && existing.version !== input.version) {
      throw new BadRequestException(
        '다른 기기에서 방이 먼저 바뀌었습니다. 새로고침 후 다시 시도해 주세요.',
      );
    }

    await this.assertOwnsPaidItems(groupId, input, byId, existing);

    const result = await this.prisma.$transaction(async (tx) => {
      const room = existing
        ? await tx.room.update({
            where: { id: existing.id },
            data: {
              wallpaperItemId: input.wallpaperItemId ?? null,
              flooringItemId: input.flooringItemId ?? null,
              version: { increment: 1 },
            },
          })
        : await tx.room.create({
            data: {
              groupId,
              cellX: cell.x,
              cellY: cell.y,
              wallpaperItemId: input.wallpaperItemId ?? null,
              flooringItemId: input.flooringItemId ?? null,
              version: 1,
            },
          });

      await tx.roomPlacement.deleteMany({ where: { roomId: room.id } });
      if (input.placements.length) {
        await tx.roomPlacement.createMany({
          data: input.placements.map((p) => ({
            roomId: room.id,
            itemId: p.itemId,
            tileX: p.tileX,
            tileY: p.tileY,
            flipX: p.flipX ?? false,
            facing:
              p.facing === 'SIDE' || p.facing === 'BACK' ? p.facing : 'FRONT',
            scale: p.scale ?? 1,
            zOffset: p.zOffset ?? 0,
          })),
        });
      }
      return { ok: true, version: room.version };
    });
    this.notifyChange(groupId, cell, originSocketId);
    return result;
  }

  /**
   * 빈 방(셀)을 하나 붙인다. 이미 있는 방과 한 변을 맞대는 자리에만 붙일 수 있다.
   * 방 하나에 보석 ROOM_PRICE 개를 쓴다 — 잔액 차감·원장 기록·방 만들기를 한 트랜잭션으로 해서
   * 보석만 빠지고 방이 안 생기는(또는 그 반대) 일이 없게 한다. 원장 사유는 'ROOM' 이라 사용 내역에 '방 추가'로 보인다.
   * 첫 방을 아직 꾸미지 않아 행이 없으면 첫 방도 같이 만든다(그래야 옆자리 검사가 맞는다, 첫 방은 무료).
   * 돌려주는 값은 새 방의 GET 응답에 남은 보석(coins)을 더한 것이다.
   */
  async addCell(
    userId: string,
    childId: string,
    cell: Cell,
    originSocketId?: string,
  ) {
    const groupId = await this.groupOf(userId, childId);
    const coins = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.room.findMany({
        where: { groupId },
        select: { cellX: true, cellY: true },
      });
      const taken = rows.map((r) => ({ x: r.cellX, y: r.cellY }));
      if (!taken.some((c) => c.x === 0 && c.y === 0)) {
        await tx.room.create({
          data: { groupId, cellX: 0, cellY: 0, isMain: true },
        });
        taken.push(HOME_CELL);
      }
      if (taken.some((c) => c.x === cell.x && c.y === cell.y)) {
        throw new BadRequestException('이미 방이 있는 자리입니다.');
      }
      if (taken.length >= MAX_CELLS) {
        throw new BadRequestException(
          `방은 ${MAX_CELLS}개까지 만들 수 있습니다.`,
        );
      }
      if (!taken.some((c) => touches(c, cell))) {
        throw new BadRequestException('이미 있는 방 옆에만 붙일 수 있습니다.');
      }
      // 잔액이 남는 경우에만 깎는다 — 두 기기가 동시에 사도 음수가 되지 않게 조건부로 갱신한다
      const paid = await tx.group.updateMany({
        where: { id: groupId, coins: { gte: ROOM_PRICE } },
        data: { coins: { decrement: ROOM_PRICE } },
      });
      if (!paid.count) {
        const g = await tx.group.findUnique({
          where: { id: groupId },
          select: { coins: true },
        });
        throw new BadRequestException(
          `보석이 ${ROOM_PRICE - (g?.coins ?? 0)}개 모자랍니다.`,
        );
      }
      await tx.coinLedger.create({
        data: { groupId, delta: -ROOM_PRICE, reason: 'ROOM', userId },
      });
      await tx.room.create({
        data: { groupId, cellX: cell.x, cellY: cell.y },
      });
      const g = await tx.group.findUnique({
        where: { id: groupId },
        select: { coins: true },
      });
      return g?.coins ?? 0;
    });
    this.notifyChange(groupId, cell, originSocketId);
    return { ...(await this.roomOf(groupId, cell)), coins };
  }

  /**
   * 메인 방을 바꾼다 — 아이들이 지내고 먼저 보이는 방. 이미 있는 방만 고를 수 있다.
   * 첫 방은 꾸미기 전이라 행이 없을 수 있어 그땐 만든다.
   */
  async setMain(
    userId: string,
    childId: string,
    cell: Cell,
    originSocketId?: string,
  ) {
    const groupId = await this.groupOf(userId, childId);
    await this.prisma.$transaction(async (tx) => {
      const home = cell.x === 0 && cell.y === 0;
      const target = await tx.room.findUnique({
        where: {
          groupId_cellX_cellY: { groupId, cellX: cell.x, cellY: cell.y },
        },
      });
      if (!target && !home) throw new NotFoundException('없는 방입니다.');
      await tx.room.updateMany({
        where: { groupId, isMain: true },
        data: { isMain: false },
      });
      if (target) {
        await tx.room.update({
          where: { id: target.id },
          data: { isMain: true },
        });
      } else {
        await tx.room.create({
          data: { groupId, cellX: 0, cellY: 0, isMain: true },
        });
      }
    });
    this.notifyChange(groupId, cell, originSocketId);
    return this.roomOf(groupId, cell);
  }

  /**
   * 같은 가족의 아이를 보는 다른 기기들에 저장된 방을 보낸다. 받는 기기는 API 를 다시 부르지 않고 그대로 그린다.
   * 기기마다 고른 아이가 달라도 방은 가족 것이라, 가족의 아이마다 그 아이 id 를 실어 보낸다(앱은 childId 로 받을 곳을 찾는다).
   * 바뀐 셀(cell)을 같이 실어, 다른 방을 보고 있는 기기는 방 목록(cells)만 바꾼다.
   * 응답을 늦추지 않게 기다리지 않고, 실패해도 저장 결과에는 영향이 없다.
   */
  private notifyChange(groupId: string, cell: Cell, originSocketId?: string) {
    const realtime = this.realtime;
    if (!realtime) return;
    void Promise.all([
      this.roomOf(groupId, cell),
      this.prisma.child.findMany({ where: { groupId }, select: { id: true } }),
    ])
      .then(([room, kids]) => {
        for (const { id } of kids) {
          realtime.emitToChild(
            id,
            'room',
            { childId: id, ...room },
            originSocketId,
          );
        }
      })
      .catch((err) =>
        this.logger.warn(`notifyChange failed: ${(err as Error).message}`),
      );
  }

  /**
   * 유료 아이템은 그룹이 보유해야 새로 놓을 수 있다.
   *
   * 앱이 들고 있는 카탈로그가 오래돼(시트를 연 뒤 어드민에서 유료로 바꾼 경우 등) 무료로 알고
   * 놓는 일이 있어 서버가 한 번 더 막는다.
   * 이미 이 방에 놓여 있던 것은 그대로 둔다 — 무료일 때 놓은 가구가 나중에 유료가 됐다고
   * 다른 가구를 옮긴 저장까지 막으면 안 된다. 그래서 '원래 있던 개수'를 넘는 것만 새로 놓은 것으로 본다.
   */
  private async assertOwnsPaidItems(
    groupId: string,
    input: {
      wallpaperItemId?: string | null;
      flooringItemId?: string | null;
      placements: PlacementInput[];
    },
    byId: Map<string, { id: string; name: string; priceCoins: number }>,
    existing: {
      wallpaperItemId: string | null;
      flooringItemId: string | null;
      placements: { itemId: string }[];
    } | null,
  ) {
    const count = (ids: string[]) => {
      const m = new Map<string, number>();
      for (const id of ids) m.set(id, (m.get(id) ?? 0) + 1);
      return m;
    };
    const before = count([
      ...(existing?.placements.map((p) => p.itemId) ?? []),
      ...[existing?.wallpaperItemId, existing?.flooringItemId].filter(
        (id): id is string => !!id,
      ),
    ]);
    const after = count([
      ...input.placements.map((p) => p.itemId),
      ...[input.wallpaperItemId, input.flooringItemId].filter(
        (id): id is string => !!id,
      ),
    ]);

    const added = [...after]
      .filter(([id, n]) => n > (before.get(id) ?? 0))
      .map(([id]) => byId.get(id))
      .filter(
        (item): item is NonNullable<typeof item> =>
          !!item && item.priceCoins > 0,
      );
    if (!added.length) return;

    const owned = new Set(
      (
        await this.prisma.roomItemOwnership.findMany({
          where: {
            groupId,
            itemId: { in: added.map((i) => i.id) },
          },
          select: { itemId: true },
        })
      ).map((o) => o.itemId),
    );
    const missing = added.filter((i) => !owned.has(i.id));
    if (missing.length) {
      throw new BadRequestException(
        `${missing.map((i) => `'${i.name}'`).join(', ')} 은(는) 보석으로 구매해야 놓을 수 있는 아이템입니다. 구매 후 다시 저장해 주세요.`,
      );
    }
  }
}
