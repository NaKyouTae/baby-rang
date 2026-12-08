import {
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import { AdminGuard } from '../admin/admin.guard';
import { maskContacts } from '../admin/mask-contacts';
import { RoomsService } from './rooms.service';

/** 어드민이 사용자 방을 앱 화면 그대로 보는 데 쓰는 티켓의 종류와 수명 */
const TICKET_TYPE = 'room-view';
const TICKET_TTL = '30m';

/**
 * 어드민의 '아기방' 메뉴.
 *
 * 방은 앱이 그리는 코드 그대로 보여 주려고 앱의 읽기 전용 페이지(/room-view)를 띄운다.
 * 앱은 어드민 토큰을 모르므로, 어드민이 아이 하나에 대한 짧은 티켓을 받아 앱에 넘긴다.
 * 방은 가족마다 하나라 그 아이의 가족 방이 열리고, 가족의 아이가 모두 나온다.
 * 티켓에는 sub 가 없어 일반 API 인증(JwtStrategy)에는 쓸 수 없다.
 */
@Controller('room-view')
export class RoomViewController {
  constructor(
    private prisma: PrismaService,
    private rooms: RoomsService,
    private jwt: JwtService,
  ) {}

  /** 꾸민 방 목록. 최근에 바꾼 방부터. */
  @Get()
  @UseGuards(AdminGuard)
  async list() {
    // 가족마다 한 줄 — 방(셀)이 여럿이어도 첫 방으로 연다
    const rooms = await this.prisma.room.findMany({
      where: { cellX: 0, cellY: 0 },
      orderBy: { updatedAt: 'desc' },
      select: {
        updatedAt: true,
        createdAt: true,
        wallpaper: { select: { name: true } },
        flooring: { select: { name: true } },
        _count: { select: { placements: true } },
        group: {
          select: {
            owner: { select: { id: true, name: true, email: true } },
            _count: { select: { members: true } },
            children: {
              orderBy: { birthDate: 'asc' },
              select: { id: true, name: true, gender: true, birthDate: true },
            },
          },
        },
      },
    });
    return {
      // 아이가 없는 가족(아이를 다 지운 경우)의 방은 열 아이가 없어 뺀다
      items: rooms
        .filter((r) => r.group.children.length)
        .map((r) => ({
          // 방을 열 때 티켓을 받는 아이. 어느 아이로 열어도 같은 가족 방이다.
          childId: r.group.children[0].id,
          kids: r.group.children,
          owner: maskContacts(r.group.owner),
          memberCount: r.group._count.members,
          placements: r._count.placements,
          wallpaper: r.wallpaper?.name ?? null,
          flooring: r.flooring?.name ?? null,
          createdAt: r.createdAt,
          updatedAt: r.updatedAt,
        })),
    };
  }

  @Post(':childId/ticket')
  @UseGuards(AdminGuard)
  async ticket(@Param('childId') childId: string) {
    const child = await this.prisma.child.findUnique({
      where: { id: childId },
      select: { id: true },
    });
    if (!child) throw new NotFoundException();
    const ticket = await this.jwt.signAsync(
      { type: TICKET_TYPE, childId },
      { expiresIn: TICKET_TTL },
    );
    return { ticket };
  }

  /** 앱의 /room-view 가 부른다. 티켓만 확인하고 가족 방과 그 가족의 아이들을 돌려준다. */
  @Get(':childId')
  async view(
    @Param('childId') childId: string,
    @Query('ticket') ticket?: string,
  ) {
    let payload: { type?: string; childId?: string };
    try {
      payload = await this.jwt.verifyAsync(ticket ?? '');
    } catch {
      throw new UnauthorizedException();
    }
    if (payload.type !== TICKET_TYPE || payload.childId !== childId) {
      throw new UnauthorizedException();
    }
    const child = await this.prisma.child.findUnique({
      where: { id: childId },
      select: { groupId: true },
    });
    if (!child) throw new NotFoundException();
    const kids = await this.prisma.child.findMany({
      where: { groupId: child.groupId },
      orderBy: { birthDate: 'asc' },
      select: { id: true, name: true, gender: true, birthDate: true },
    });
    return { kids, ...(await this.rooms.roomOf(child.groupId)) };
  }
}
