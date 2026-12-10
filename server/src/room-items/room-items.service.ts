import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class RoomItemsService {
  constructor(private prisma: PrismaService) {}

  /**
   * 꾸미기 화면에 보여줄 아이템.
   * 숨김(isActive=false) 처리된 것은 내려보내지 않는다 — 다만 이미 방에 놓인 가구는
   * 배치 데이터가 따로 들고 있으므로 목록에서 빠져도 방이 깨지지 않는다.
   * 같은 분류 안에서는 어드민에서 정한 순서(sortOrder)대로, 같으면 나중에 등록한 아이템이 먼저 보인다.
   * 새 아이템은 sortOrder 가 0 이라 그 분류 맨 위에 온다.
   * 도트 그림(pixelArt)으로 올린 아이템만 준다. 예전 그림은 앱이 그리지 않는다.
   */
  async findActive() {
    return this.prisma.roomItem.findMany({
      where: { isActive: true, pixelArt: true },
      orderBy: [
        { category: 'asc' },
        { sortOrder: 'asc' },
        { createdAt: 'desc' },
      ],
    });
  }
}
