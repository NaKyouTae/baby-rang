import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UnauthorizedException,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AgeGroup, TestType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentsService } from '../payments/payments.service';
import { StorageService } from '../storage/storage.service';
import { CrawlerVisitsService } from '../crawler-visits/crawler-visits.service';
import { AppSettingsService } from '../app-settings/app-settings.service';
import { AdminGuard } from './admin.guard';
import { maskContacts } from './mask-contacts';
import { startOfKstDay } from '../coins/coin-rewards';
import {
  DIMENSIONS,
  DimensionKey,
  NOTICE,
  SCALE,
  getQuestions,
} from '../temperament/data/questions';
import {
  Scores,
  Level,
  PrimaryType,
  buildFreeContentByType,
  buildPaidContent,
  buildSummary,
} from '../temperament/scoring';

const PRIMARY_TYPES: { type: PrimaryType; label: string }[] = [
  { type: 'explorer', label: '탐험가형' },
  { type: 'socializer', label: '사교가형' },
  { type: 'observer', label: '관찰자형' },
  { type: 'concentrator', label: '집중가형' },
  { type: 'balanced', label: '균형성장형' },
];

// 미리보기용: 해당 유형 대표 차원은 high(85), 그 외는 medium(55)로 가짜 점수 생성
const TYPE_TO_DIMENSION: Record<PrimaryType, DimensionKey | null> = {
  explorer: 'activity',
  socializer: 'sociability',
  observer: 'sensitivity',
  concentrator: 'persistence',
  balanced: null,
};

function buildPreviewScores(
  primaryType: PrimaryType,
  emotionModifier: boolean,
): Scores {
  const focus = TYPE_TO_DIMENSION[primaryType];
  const out = {} as Scores;
  for (const dim of DIMENSIONS) {
    let score = 55;
    let level: Level = 'medium';
    if (dim.key === focus) {
      score = 85;
      level = 'high';
    }
    if (dim.key === 'emotional_intensity' && emotionModifier) {
      score = 80;
      level = 'high';
    }
    out[dim.key] = {
      raw: Math.round((score / 100) * 20) + 5,
      score,
      level,
      label: dim.label,
    };
  }
  return out;
}

const GROWTH_TYPE_LABELS: Record<string, string> = {
  BREASTFEEDING: '모유수유',
  FORMULA: '분유수유',
  BABY_FOOD: '이유식',
  SLEEP: '수면',
  PUMPED_FEEDING: '유축수유',
  PUMPING: '유축',
  BATH: '목욕',
  HOSPITAL: '병원',
  TEMPERATURE: '체온',
  MEDICATION: '투약',
  DIAPER: '기저귀',
  SNACK: '간식',
  MILK: '우유',
  WATER: '물',
  PLAY: '놀이',
  TUMMY_TIME: '터미타임',
  ETC: '기타',
};

const VALID_TEST_TYPES: TestType[] = ['TEMPERAMENT', 'DEVELOPMENT', 'UNICORN'];
const isValidTestType = (v: unknown): v is TestType =>
  typeof v === 'string' && (VALID_TEST_TYPES as string[]).includes(v);

const VALID_AGE_GROUPS: AgeGroup[] = ['newborn', 'before_first', 'after_first'];
const AGE_GROUP_LABELS: Record<AgeGroup, string> = {
  newborn: '신생아 (0~3개월)',
  before_first: '돌 이전 (4~12개월)',
  after_first: '돌 이후 (13개월~)',
};

const clampInt = (v: unknown, min: number, max: number, fallback: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

@Controller('admin')
export class AdminAuthController {
  // ===== Login (public, credential-based) =====
  @Post('login')
  login(@Body() body: { username?: string; password?: string }) {
    const expectedUser = process.env.ADMIN_USERNAME;
    const expectedPass = process.env.ADMIN_PASSWORD;
    const token = process.env.ADMIN_TOKEN;
    if (!expectedUser || !expectedPass || !token) {
      throw new UnauthorizedException('Admin not configured');
    }
    // 대소문자 구분 비교 (=== 는 기본적으로 case-sensitive)
    if (body.username !== expectedUser || body.password !== expectedPass) {
      throw new UnauthorizedException('Invalid credentials');
    }
    return { token };
  }
}

@Controller('admin')
@UseGuards(AdminGuard)
export class AdminController {
  constructor(
    private prisma: PrismaService,
    private storage: StorageService,
    private paymentsService: PaymentsService,
    private crawlerVisits: CrawlerVisitsService,
    private appSettings: AppSettingsService,
  ) {}

  // ===== Upload =====
  @Post('banners/upload')
  @UseInterceptors(FileInterceptor('file'))
  async uploadBannerImage(@UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('파일이 필요합니다.');
    const url = await this.storage.upload(file, 'banners');
    return { url };
  }

  @Post('launch-ads/upload')
  @UseInterceptors(FileInterceptor('file'))
  async uploadLaunchAdImage(@UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('파일이 필요합니다.');
    const url = await this.storage.upload(file, 'launch-ads');
    return { url };
  }

  @Post('room-items/upload')
  @UseInterceptors(FileInterceptor('file'))
  async uploadRoomItemSprite(@UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('파일이 필요합니다.');
    const url = await this.storage.uploadSprite(file.buffer, 'room-items');
    return { url };
  }

  @Post('tests/upload')
  @UseInterceptors(FileInterceptor('file'))
  async uploadTestThumbnail(@UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('파일이 필요합니다.');
    const url = await this.storage.upload(file, 'tests');
    return { url };
  }

  @Get('me')
  me() {
    return { ok: true };
  }

  // ===== Dashboard =====
  @Get('stats')
  async stats() {
    // 이번 주 시작(월요일 00:00, 서버 로컬 기준)
    const weekStart = new Date();
    weekStart.setHours(0, 0, 0, 0);
    weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7));

    const [
      users,
      children,
      banners,
      paymentsPaid,
      paymentsTotal,
      sumAgg,
      moms,
      dads,
      weekSignups,
    ] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.child.count(),
      this.prisma.banner.count(),
      this.prisma.payment.count({ where: { status: 'PAID' } }),
      this.prisma.payment.count(),
      this.prisma.payment.aggregate({
        _sum: { amount: true },
        where: { status: 'PAID' },
      }),
      this.prisma.user.count({ where: { parentRole: 'mom' } }),
      this.prisma.user.count({ where: { parentRole: 'dad' } }),
      this.prisma.user.count({ where: { createdAt: { gte: weekStart } } }),
    ]);
    return {
      users,
      children,
      banners,
      payments: { paid: paymentsPaid, total: paymentsTotal },
      revenue: sumAgg._sum.amount ?? 0,
      moms,
      dads,
      weekSignups,
    };
  }

  // ===== Metrics =====
  /** 대시보드 실시간 카운터용. 몇 초마다 부르므로 가벼운 count 만 한다. */
  @Get('metrics/live')
  async liveMetrics() {
    const dayStart = startOfKstDay();
    const [growth, physical, todayGrowth, todayPhysical, latest] =
      await Promise.all([
        this.prisma.growthRecord.count(),
        this.prisma.physicalGrowth.count(),
        this.prisma.growthRecord.count({
          where: { createdAt: { gte: dayStart } },
        }),
        this.prisma.physicalGrowth.count({
          where: { createdAt: { gte: dayStart } },
        }),
        this.prisma.growthRecord.findFirst({
          orderBy: { createdAt: 'desc' },
          select: { createdAt: true, type: true },
        }),
      ]);
    return {
      records: growth + physical,
      recordsToday: todayGrowth + todayPhysical,
      latestRecord: latest,
      at: new Date(),
    };
  }

  /**
   * 대시보드 지표. 날짜 경계는 KST.
   * 활동 사용자(DAU·WAU·MAU)는 앱 사용(lastSeenAt)·기록·성장·결제·공지 읽기 중 가장 최근 시각 기준이다.
   */
  @Get('metrics')
  async metrics() {
    const DAY = 86_400_000;
    const now = Date.now();
    const today = startOfKstDay();
    const days14 = new Date(today.getTime() - 13 * DAY);
    const d7 = new Date(now - 7 * DAY);
    const d30 = new Date(now - 30 * DAY);
    const prevD30 = new Date(now - 60 * DAY);

    const [
      users,
      children,
      groups,
      groupsWithChild,
      sharedGroups,
      newToday,
      new7,
      new30,
      newPrev30,
      revenueAll,
      revenue30,
      revenuePrev30,
      paidCount,
      payers,
      adRewardsToday,
      coinsIssued30,
      recordsByType,
      recordSeries,
      signupSeries,
      lastActive,
    ] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.child.count(),
      this.prisma.group.count(),
      this.prisma.group.count({ where: { children: { some: {} } } }),
      this.prisma.groupMember.groupBy({
        by: ['groupId'],
        having: { groupId: { _count: { gt: 1 } } },
      }),
      this.prisma.user.count({ where: { createdAt: { gte: today } } }),
      this.prisma.user.count({ where: { createdAt: { gte: d7 } } }),
      this.prisma.user.count({ where: { createdAt: { gte: d30 } } }),
      this.prisma.user.count({
        where: { createdAt: { gte: prevD30, lt: d30 } },
      }),
      this.prisma.payment.aggregate({
        _sum: { amount: true },
        where: { status: 'PAID' },
      }),
      this.prisma.payment.aggregate({
        _sum: { amount: true },
        where: { status: 'PAID', approvedAt: { gte: d30 } },
      }),
      this.prisma.payment.aggregate({
        _sum: { amount: true },
        where: { status: 'PAID', approvedAt: { gte: prevD30, lt: d30 } },
      }),
      this.prisma.payment.count({ where: { status: 'PAID' } }),
      this.prisma.payment.groupBy({
        by: ['userId'],
        where: { status: 'PAID' },
      }),
      this.prisma.adReward.count({
        where: { status: 'REWARDED', rewardedAt: { gte: today } },
      }),
      this.prisma.coinLedger.aggregate({
        _sum: { delta: true },
        where: { delta: { gt: 0 }, createdAt: { gte: d30 } },
      }),
      this.prisma.growthRecord.groupBy({
        by: ['type'],
        where: { createdAt: { gte: d7 } },
        _count: { _all: true },
      }),
      this.prisma.$queryRaw<{ day: string; n: bigint }[]>`
        SELECT to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Seoul', 'YYYY-MM-DD') AS day,
               count(*) AS n
        FROM (
          SELECT "createdAt" FROM "growth_records" WHERE "createdAt" >= ${days14}
          UNION ALL
          SELECT "createdAt" FROM "physical_growths" WHERE "createdAt" >= ${days14}
        ) r
        GROUP BY 1`,
      this.prisma.$queryRaw<{ day: string; n: bigint }[]>`
        SELECT to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Seoul', 'YYYY-MM-DD') AS day,
               count(*) AS n
        FROM "users" WHERE "createdAt" >= ${days14}
        GROUP BY 1`,
      this.lastActivityMap(),
    ]);

    const activeSince = (since: number) =>
      [...lastActive.values()].filter((d) => d.getTime() >= since).length;

    // 14일을 빈 날까지 채워 돌려준다(그래프 x축이 빠지지 않게)
    const series = (rows: { day: string; n: bigint }[]) => {
      const byDay = new Map(rows.map((r) => [r.day, Number(r.n)]));
      return Array.from({ length: 14 }, (_, i) => {
        const day = new Date(days14.getTime() + i * DAY + 9 * 3600_000)
          .toISOString()
          .slice(0, 10);
        return { day, n: byDay.get(day) ?? 0 };
      });
    };

    return {
      users: {
        total: users,
        newToday,
        new7,
        new30,
        newPrev30,
        dau: activeSince(today.getTime()),
        wau: activeSince(d7.getTime()),
        mau: activeSince(d30.getTime()),
      },
      children,
      groups,
      // 아이를 1명 이상 등록한 가족, 2명 이상이 함께 쓰는 가족
      groupsWithChild,
      sharedGroups: sharedGroups.length,
      revenue: {
        total: revenueAll._sum.amount ?? 0,
        last30: revenue30._sum.amount ?? 0,
        prev30: revenuePrev30._sum.amount ?? 0,
        paidCount,
        payers: payers.length,
      },
      coins: {
        adRewardsToday,
        issued30: coinsIssued30._sum.delta ?? 0,
      },
      recordsByType7d: recordsByType
        .map((r) => ({ type: r.type, n: r._count._all }))
        .sort((a, b) => b.n - a.n),
      recordSeries: series(recordSeries),
      signupSeries: series(signupSeries),
    };
  }

  // ===== Users =====
  @Get('users')
  async users(@Query('page') page = '1', @Query('limit') limit = '20') {
    const p = Math.max(1, parseInt(page, 10) || 1);
    const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));

    // 마지막 활동 시각은 컬럼이 아니라 여러 테이블의 최신 기록에서 계산한다.
    // 그래서 DB 의 orderBy 로는 정렬할 수 없고, 전체를 계산해 정렬한 뒤
    // 해당 페이지만 다시 조회한다.
    const [all, lastActiveMap] = await Promise.all([
      this.prisma.user.findMany({ select: { id: true, createdAt: true } }),
      this.lastActivityMap(),
    ]);

    // 활동 기록이 없는 사용자는 가입 시각을 기준으로 둔다.
    // null 을 맨 뒤로 몰면 신규 가입자가 목록에서 사라져 관리가 어렵다.
    const sortKey = (u: { id: string; createdAt: Date }) =>
      (lastActiveMap.get(u.id) ?? u.createdAt).getTime();
    const ordered = [...all].sort((a, b) => sortKey(b) - sortKey(a));
    const pageIds = ordered.slice((p - 1) * l, p * l).map((u) => u.id);

    const items = await this.prisma.user.findMany({
      where: { id: { in: pageIds } },
      include: {
        _count: { select: { groupMemberships: true, payments: true } },
        // 아이 수 — 속한 가족(그룹)들의 아이를 더한다. 아이는 한 그룹에만 속해 겹치지 않는다.
        groupMemberships: {
          select: {
            group: { select: { _count: { select: { children: true } } } },
          },
        },
      },
    });
    // in 조회는 순서를 보장하지 않으므로 정렬 순서대로 다시 배열한다.
    const byId = new Map(items.map((u) => [u.id, u]));
    const withActivity = pageIds.flatMap((id) => {
      const u = byId.get(id);
      if (!u) return [];
      const { groupMemberships, ...rest } = u;
      const childCount = groupMemberships.reduce(
        (sum, m) => sum + m.group._count.children,
        0,
      );
      return [
        { ...rest, childCount, lastActiveAt: lastActiveMap.get(id) ?? null },
      ];
    });

    // 목록은 연락처를 가린다. 전체 값은 상세(users/:id)에서만 본다.
    return {
      items: maskContacts(withActivity),
      total: all.length,
      page: p,
      limit: l,
    };
  }

  @Get('users/:id')
  async userDetail(@Param('id') id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      include: {
        accounts: {
          select: { provider: true, createdAt: true },
          orderBy: { createdAt: 'asc' },
        },
        groupMemberships: {
          include: { group: { include: { children: true } } },
        },
        payments: { orderBy: { createdAt: 'desc' }, take: 20 },
      },
    });
    if (!user) return null;
    const [lastActiveMap, recentActivity] = await Promise.all([
      this.lastActivityMap([id]),
      this.recentActivity(id),
    ]);
    return {
      ...user,
      lastActiveAt: lastActiveMap.get(id) ?? null,
      recentActivity,
    };
  }

  // 여러 사용자의 "마지막 활동 시각"을 한 번에 조회한다.
  // 앱 사용 시각(lastSeenAt)과 사용자가 남긴 실제 기록들의 최신 타임스탬프 중
  // 가장 늦은 값을 활동 시각으로 본다. lastSeenAt 은 2026-11 에 추가돼 그 전 사용자는 비어 있다.
  private async lastActivityMap(
    userIds?: string[],
  ): Promise<Map<string, Date>> {
    const map = new Map<string, Date>();
    if (userIds && userIds.length === 0) return map;
    // userIds 를 주지 않으면 전체 사용자를 대상으로 한다(목록 정렬용).
    // 전체 id 를 in 으로 넘기면 쿼리가 비대해지므로 조건을 아예 빼는 편이 낫다.
    const where = userIds ? { userId: { in: userIds } } : {};
    const [growth, physical, temperament, payment, noticeRead, seen] =
      await Promise.all([
        this.prisma.growthRecord.groupBy({
          by: ['userId'],
          where,
          _max: { createdAt: true },
        }),
        this.prisma.physicalGrowth.groupBy({
          by: ['userId'],
          where,
          _max: { createdAt: true },
        }),
        this.prisma.temperamentSubmission.groupBy({
          by: ['userId'],
          where,
          _max: { createdAt: true },
        }),
        this.prisma.payment.groupBy({
          by: ['userId'],
          where,
          _max: { requestedAt: true },
        }),
        this.prisma.noticeRead.groupBy({
          by: ['userId'],
          where,
          _max: { readAt: true },
        }),
        this.prisma.user.findMany({
          where: {
            lastSeenAt: { not: null },
            ...(userIds ? { id: { in: userIds } } : {}),
          },
          select: { id: true, lastSeenAt: true },
        }),
      ]);
    const merge = <T extends { userId: string | null }>(
      rows: T[],
      pick: (r: T) => Date | null,
    ) => {
      for (const r of rows) {
        const at = pick(r);
        if (!r.userId || !at) continue;
        const cur = map.get(r.userId);
        if (!cur || at > cur) map.set(r.userId, at);
      }
    };
    merge(growth, (r) => r._max.createdAt);
    merge(physical, (r) => r._max.createdAt);
    merge(temperament, (r) => r._max.createdAt);
    merge(payment, (r) => r._max.requestedAt);
    merge(noticeRead, (r) => r._max.readAt);
    merge(
      seen.map((u) => ({ userId: u.id, lastSeenAt: u.lastSeenAt })),
      (r) => r.lastSeenAt,
    );
    return map;
  }

  // 한 사용자의 최근 활동 타임라인 (최신순 상위 항목).
  private async recentActivity(userId: string) {
    const [growth, physical, temperament] = await Promise.all([
      this.prisma.growthRecord.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 8,
        select: { id: true, type: true, createdAt: true },
      }),
      this.prisma.physicalGrowth.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 8,
        select: { id: true, createdAt: true },
      }),
      this.prisma.temperamentSubmission.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 8,
        select: { id: true, status: true, createdAt: true },
      }),
    ]);
    const items: { kind: string; label: string; at: Date }[] = [
      ...growth.map((g) => ({
        kind: 'growth_record',
        label: GROWTH_TYPE_LABELS[g.type] ?? '성장기록',
        at: g.createdAt,
      })),
      ...physical.map((p) => ({
        kind: 'physical_growth',
        label: '신체성장 기록',
        at: p.createdAt,
      })),
      ...temperament.map((t) => ({
        kind: 'temperament',
        label: t.status === 'COMPLETED' ? '기질검사 완료' : '기질검사 진행',
        at: t.createdAt,
      })),
    ];
    return items.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, 10);
  }

  // ===== Payments =====
  @Get('payments')
  async payments(
    @Query('page') page = '1',
    @Query('limit') limit = '20',
    @Query('status') status?: string,
  ) {
    const p = Math.max(1, parseInt(page, 10) || 1);
    const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const where = status ? { status: status as any } : {};
    const [items, total] = await Promise.all([
      this.prisma.payment.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (p - 1) * l,
        take: l,
        include: {
          user: { select: { id: true, name: true, email: true } },
        },
      }),
      this.prisma.payment.count({ where }),
    ]);
    return { items: maskContacts(items), total, page: p, limit: l };
  }

  @Post('payments/:orderId/refund')
  async refundPayment(
    @Param('orderId') orderId: string,
    @Body() body: { reason: string; amount?: number },
  ) {
    return this.paymentsService.refundTossByAdmin(orderId, {
      reason: body?.reason,
      amount: body?.amount,
    });
  }

  // ===== Coins =====
  /**
   * 보석 적립 내역(사용은 빼고). 보석은 가족(그룹) 것이고, 사용자는 받게 한 사람
   * (기록·광고·결제한 사람)이다. 그게 비어 있는 옛 행은 결제한 사람, 그다음 가족 대표로 보여준다.
   */
  @Get('coin-ledgers')
  async coinLedgers(
    @Query('page') page = '1',
    @Query('limit') limit = '20',
    @Query('reason') reason?: string,
  ) {
    const p = Math.max(1, parseInt(page, 10) || 1);
    const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const where = { delta: { gt: 0 }, ...(reason ? { reason } : {}) };
    const user = { select: { id: true, name: true, email: true } };
    const [rows, total] = await Promise.all([
      this.prisma.coinLedger.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (p - 1) * l,
        take: l,
        include: {
          user,
          group: {
            select: {
              id: true,
              coins: true,
              owner: user,
              _count: { select: { members: true } },
            },
          },
        },
      }),
      this.prisma.coinLedger.count({ where }),
    ]);

    const paymentIds = rows.flatMap((r) => (r.paymentId ? [r.paymentId] : []));
    const payments = paymentIds.length
      ? await this.prisma.payment.findMany({
          where: { id: { in: paymentIds } },
          select: { id: true, productName: true, amount: true, user },
        })
      : [];
    const paymentById = new Map(payments.map((pm) => [pm.id, pm]));

    const items = rows.map((r) => {
      const payment = r.paymentId ? paymentById.get(r.paymentId) : undefined;
      return {
        id: r.id,
        delta: r.delta,
        reason: r.reason,
        createdAt: r.createdAt,
        user: r.user ?? payment?.user ?? r.group.owner,
        payment: payment
          ? { productName: payment.productName, amount: payment.amount }
          : null,
        group: {
          id: r.group.id,
          coins: r.group.coins,
          memberCount: r.group._count.members,
        },
      };
    });
    return { items: maskContacts(items), total, page: p, limit: l };
  }

  // ===== Banners =====
  @Get('banners')
  async listBanners() {
    const items = await this.prisma.banner.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
    });
    return { items };
  }

  @Post('banners')
  async createBanner(@Body() body: any) {
    return this.prisma.banner.create({
      data: {
        title: body.title,
        subtitle: body.subtitle ?? null,
        imageUrl: body.imageUrl ?? null,
        bgColor: body.bgColor ?? null,
        linkUrl: body.linkUrl,
        sortOrder: body.sortOrder ?? 0,
        isActive: body.isActive ?? true,
        startsAt: body.startsAt ? new Date(body.startsAt) : null,
        endsAt: body.endsAt ? new Date(body.endsAt) : null,
      },
    });
  }

  @Patch('banners/:id')
  async updateBanner(@Param('id') id: string, @Body() body: any) {
    return this.prisma.banner.update({
      where: { id },
      data: {
        ...(body.title !== undefined && { title: body.title }),
        ...(body.subtitle !== undefined && { subtitle: body.subtitle }),
        ...(body.imageUrl !== undefined && { imageUrl: body.imageUrl }),
        ...(body.bgColor !== undefined && { bgColor: body.bgColor }),
        ...(body.linkUrl !== undefined && { linkUrl: body.linkUrl }),
        ...(body.sortOrder !== undefined && { sortOrder: body.sortOrder }),
        ...(body.isActive !== undefined && { isActive: body.isActive }),
        ...(body.startsAt !== undefined && {
          startsAt: body.startsAt ? new Date(body.startsAt) : null,
        }),
        ...(body.endsAt !== undefined && {
          endsAt: body.endsAt ? new Date(body.endsAt) : null,
        }),
      },
    });
  }

  @Delete('banners/:id')
  async deleteBanner(@Param('id') id: string) {
    await this.prisma.banner.delete({ where: { id } });
    return { ok: true };
  }

  // ===== Launch Ads (런치 광고) =====
  @Get('launch-ads')
  async listLaunchAds() {
    const items = await this.prisma.launchAd.findMany({
      orderBy: [{ startsAt: 'desc' }, { createdAt: 'desc' }],
    });
    return { items };
  }

  @Post('launch-ads')
  async createLaunchAd(@Body() body: any) {
    if (!body?.title || !body?.imageUrl || !body?.startsAt || !body?.endsAt) {
      throw new BadRequestException('이름, 이미지, 기간은 필수입니다.');
    }
    return this.prisma.launchAd.create({
      data: {
        title: body.title,
        imageUrl: body.imageUrl,
        linkUrl: body.linkUrl || null,
        startsAt: new Date(body.startsAt),
        endsAt: new Date(body.endsAt),
        durationSec: clampInt(body.durationSec, 1, 10, 3),
        maxPerDay: clampInt(body.maxPerDay, 1, 10, 1),
        isActive: body.isActive ?? true,
      },
    });
  }

  @Patch('launch-ads/:id')
  async updateLaunchAd(@Param('id') id: string, @Body() body: any) {
    return this.prisma.launchAd.update({
      where: { id },
      data: {
        ...(body.title !== undefined && { title: body.title }),
        ...(body.imageUrl !== undefined && { imageUrl: body.imageUrl }),
        ...(body.linkUrl !== undefined && { linkUrl: body.linkUrl || null }),
        ...(body.startsAt !== undefined && {
          startsAt: new Date(body.startsAt),
        }),
        ...(body.endsAt !== undefined && { endsAt: new Date(body.endsAt) }),
        ...(body.durationSec !== undefined && {
          durationSec: clampInt(body.durationSec, 1, 10, 3),
        }),
        ...(body.maxPerDay !== undefined && {
          maxPerDay: clampInt(body.maxPerDay, 1, 10, 1),
        }),
        ...(body.isActive !== undefined && { isActive: body.isActive }),
      },
    });
  }

  @Delete('launch-ads/:id')
  async deleteLaunchAd(@Param('id') id: string) {
    await this.prisma.launchAd.delete({ where: { id } });
    return { ok: true };
  }

  // ===== Room Items (방 꾸미기 카탈로그) =====
  //
  // 운영자가 등록하는 마스터 데이터다. 사용자가 어디에 놓았는지는 별도 테이블이므로
  // 여기서는 아이템을 지우지 말고 isActive 를 끈다 — 지우면 이미 배치된 방이 깨진다.
  @Get('room-items')
  async listRoomItems() {
    // 앱 꾸미기 화면과 같은 순서 — 같은 분류 안에서는 운영자가 정한 순서, 같으면 나중에 등록한 것이 먼저
    const items = await this.prisma.roomItem.findMany({
      orderBy: [
        { category: 'asc' },
        { sortOrder: 'asc' },
        { createdAt: 'desc' },
      ],
    });
    return { items };
  }

  /**
   * 한 분류 안의 순서를 통째로 저장한다. ids 는 그 분류 아이템을 보일 순서대로 늘어놓은 것.
   * 1부터 매긴다 — 새로 등록한 아이템(sortOrder 0)이 그 분류 맨 위에 오게.
   */
  @Put('room-items/reorder')
  async reorderRoomItems(@Body('ids') ids: unknown) {
    if (
      !Array.isArray(ids) ||
      ids.length === 0 ||
      !ids.every((id) => typeof id === 'string') ||
      new Set(ids).size !== ids.length
    ) {
      throw new BadRequestException(
        'ids 는 겹치지 않는 아이템 id 목록이어야 합니다.',
      );
    }
    const items = await this.prisma.roomItem.findMany({
      where: { id: { in: ids } },
      select: { category: true },
    });
    if (items.length !== ids.length) {
      throw new BadRequestException('없는 아이템이 섞여 있습니다.');
    }
    if (new Set(items.map((i) => i.category)).size > 1) {
      throw new BadRequestException(
        '순서는 같은 분류 안에서만 바꿀 수 있습니다.',
      );
    }
    await this.prisma.$transaction(
      ids.map((id, i) =>
        this.prisma.roomItem.update({
          where: { id },
          data: { sortOrder: i + 1 },
        }),
      ),
    );
    return { success: true };
  }

  @Post('room-items')
  async createRoomItem(@Body() body: any) {
    await this.assertSpriteKeyFree(body.spriteKey);
    return this.prisma.roomItem.create({
      data: {
        spriteKey: body.spriteKey,
        name: body.name,
        category: body.category,
        surface: body.surface ?? 'FLOOR',
        tileW: body.tileW ?? 1,
        tileH: body.tileH ?? 1,
        affordances: body.affordances ?? [],
        dynamicSlot: body.dynamicSlot || null,
        imageUrl: body.imageUrl ?? null,
        sideImageUrl: body.sideImageUrl || null,
        sideTileW: body.sideTileW ?? null,
        sideTileH: body.sideTileH ?? null,
        backImageUrl: body.backImageUrl || null,
        pixelArt: body.pixelArt ?? false,
        footW: body.footW ?? null,
        footD: body.footD ?? null,
        anchorX: body.anchorX ?? null,
        anchorY: body.anchorY ?? null,
        priceCoins: body.priceCoins ?? 0,
        sortOrder: body.sortOrder ?? 0,
        isActive: body.isActive ?? true,
      },
    });
  }

  @Patch('room-items/:id')
  async updateRoomItem(@Param('id') id: string, @Body() body: any) {
    if (body.spriteKey !== undefined)
      await this.assertSpriteKeyFree(body.spriteKey, id);
    return this.prisma.roomItem.update({
      where: { id },
      data: {
        ...(body.spriteKey !== undefined && { spriteKey: body.spriteKey }),
        ...(body.name !== undefined && { name: body.name }),
        ...(body.category !== undefined && { category: body.category }),
        ...(body.surface !== undefined && { surface: body.surface }),
        ...(body.tileW !== undefined && { tileW: body.tileW }),
        ...(body.tileH !== undefined && { tileH: body.tileH }),
        ...(body.affordances !== undefined && {
          affordances: body.affordances,
        }),
        ...(body.dynamicSlot !== undefined && {
          dynamicSlot: body.dynamicSlot || null,
        }),
        ...(body.imageUrl !== undefined && { imageUrl: body.imageUrl }),
        ...(body.sideImageUrl !== undefined && {
          sideImageUrl: body.sideImageUrl || null,
        }),
        ...(body.sideTileW !== undefined && { sideTileW: body.sideTileW }),
        ...(body.sideTileH !== undefined && { sideTileH: body.sideTileH }),
        ...(body.backImageUrl !== undefined && {
          backImageUrl: body.backImageUrl || null,
        }),
        ...(body.pixelArt !== undefined && { pixelArt: !!body.pixelArt }),
        ...(body.footW !== undefined && { footW: body.footW }),
        ...(body.footD !== undefined && { footD: body.footD }),
        ...(body.anchorX !== undefined && { anchorX: body.anchorX }),
        ...(body.anchorY !== undefined && { anchorY: body.anchorY }),
        ...(body.priceCoins !== undefined && {
          priceCoins: body.priceCoins ?? 0,
        }),
        ...(body.sortOrder !== undefined && { sortOrder: body.sortOrder }),
        ...(body.isActive !== undefined && { isActive: body.isActive }),
      },
    });
  }

  /** 같은 파일명을 두 번 올리면 키가 겹친다. 어느 아이템과 겹쳤는지 알려준다. */
  private async assertSpriteKeyFree(spriteKey: string, exceptId?: string) {
    if (!spriteKey)
      throw new BadRequestException('스프라이트 키가 비어 있습니다.');
    const dup = await this.prisma.roomItem.findUnique({ where: { spriteKey } });
    if (dup && dup.id !== exceptId) {
      throw new BadRequestException(
        `스프라이트 키 '${spriteKey}' 는 이미 '${dup.name}' 이 쓰고 있습니다. 파일 이름을 다르게 해서 올려주세요.`,
      );
    }
  }

  @Delete('room-items/:id')
  async deleteRoomItem(@Param('id') id: string) {
    // 누군가 쓰고 있는 아이템을 지우면 방에서 가구가 사라지고 구매 기록도 함께 날아간다.
    const [placed, owned, rooms] = await Promise.all([
      this.prisma.roomPlacement.count({ where: { itemId: id } }),
      this.prisma.roomItemOwnership.count({ where: { itemId: id } }),
      this.prisma.room.count({
        where: { OR: [{ wallpaperItemId: id }, { flooringItemId: id }] },
      }),
    ]);
    if (placed || owned || rooms) {
      const usage = [
        placed && `${placed}개 배치`,
        rooms && `${rooms}개 방 벽지·바닥`,
        owned && `${owned}개 그룹 보유`,
      ]
        .filter(Boolean)
        .join(', ');
      throw new ConflictException(
        `이미 사용 중인 아이템이라 삭제할 수 없습니다 (${usage}). 더 이상 보이지 않게 하려면 '노출'을 끄세요.`,
      );
    }
    await this.prisma.roomItem.delete({ where: { id } });
    return { ok: true };
  }

  // ===== Tests =====
  @Get('tests')
  async listTests() {
    const items = await this.prisma.test.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
    });
    return { items };
  }

  @Post('tests')
  async createTest(@Body() body: any) {
    const type = isValidTestType(body.type)
      ? (body.type as TestType)
      : 'TEMPERAMENT';
    return this.prisma.test.create({
      data: {
        type,
        title: body.title,
        description: body.description ?? null,
        thumbnailUrl: body.thumbnailUrl ?? null,
        linkUrl: body.linkUrl,
        labels: Array.isArray(body.labels) ? body.labels : [],
        durationMinMinutes:
          typeof body.durationMinMinutes === 'number'
            ? body.durationMinMinutes
            : null,
        durationMaxMinutes:
          typeof body.durationMaxMinutes === 'number'
            ? body.durationMaxMinutes
            : null,
        questionCount:
          typeof body.questionCount === 'number' ? body.questionCount : null,
        sortOrder: body.sortOrder ?? 0,
        isActive: body.isActive ?? true,
      },
    });
  }

  @Patch('tests/:id')
  async updateTest(@Param('id') id: string, @Body() body: any) {
    return this.prisma.test.update({
      where: { id },
      data: {
        ...(body.type !== undefined &&
          isValidTestType(body.type) && {
            type: body.type as TestType,
          }),
        ...(body.title !== undefined && { title: body.title }),
        ...(body.description !== undefined && {
          description: body.description,
        }),
        ...(body.thumbnailUrl !== undefined && {
          thumbnailUrl: body.thumbnailUrl,
        }),
        ...(body.linkUrl !== undefined && { linkUrl: body.linkUrl }),
        ...(body.labels !== undefined && { labels: body.labels }),
        ...(body.durationMinMinutes !== undefined && {
          durationMinMinutes: body.durationMinMinutes,
        }),
        ...(body.durationMaxMinutes !== undefined && {
          durationMaxMinutes: body.durationMaxMinutes,
        }),
        ...(body.questionCount !== undefined && {
          questionCount: body.questionCount,
        }),
        ...(body.sortOrder !== undefined && { sortOrder: body.sortOrder }),
        ...(body.isActive !== undefined && { isActive: body.isActive }),
      },
    });
  }

  @Delete('tests/:id')
  async deleteTest(@Param('id') id: string) {
    await this.prisma.test.delete({ where: { id } });
    return { ok: true };
  }

  // ===== Notices =====
  @Get('notices')
  async listNotices() {
    const items = await this.prisma.notice.findMany({
      orderBy: [{ isPinned: 'desc' }, { publishedAt: 'desc' }],
    });
    return { items };
  }

  @Post('notices')
  async createNotice(@Body() body: any) {
    return this.prisma.notice.create({
      data: {
        title: body.title,
        content: body.content,
        isPinned: body.isPinned ?? false,
        isPublished: body.isPublished ?? true,
        publishedAt: body.publishedAt ? new Date(body.publishedAt) : new Date(),
      },
    });
  }

  @Patch('notices/:id')
  async updateNotice(@Param('id') id: string, @Body() body: any) {
    return this.prisma.notice.update({
      where: { id },
      data: {
        ...(body.title !== undefined && { title: body.title }),
        ...(body.content !== undefined && { content: body.content }),
        ...(body.isPinned !== undefined && { isPinned: body.isPinned }),
        ...(body.isPublished !== undefined && {
          isPublished: body.isPublished,
        }),
        ...(body.publishedAt !== undefined && {
          publishedAt: body.publishedAt
            ? new Date(body.publishedAt)
            : new Date(),
        }),
      },
    });
  }

  @Delete('notices/:id')
  async deleteNotice(@Param('id') id: string) {
    await this.prisma.notice.delete({ where: { id } });
    return { ok: true };
  }

  // ===== FAQs =====
  @Get('faqs')
  async listFaqs() {
    const items = await this.prisma.faq.findMany({
      orderBy: [{ category: 'asc' }, { order: 'asc' }, { createdAt: 'asc' }],
    });
    return { items };
  }

  @Post('faqs')
  async createFaq(@Body() body: any) {
    return this.prisma.faq.create({
      data: {
        category: body.category?.trim() || '일반',
        question: body.question,
        answer: body.answer,
        order: body.order ?? 0,
        isPublished: body.isPublished ?? true,
      },
    });
  }

  @Patch('faqs/:id')
  async updateFaq(@Param('id') id: string, @Body() body: any) {
    return this.prisma.faq.update({
      where: { id },
      data: {
        ...(body.category !== undefined && {
          category: body.category?.trim() || '일반',
        }),
        ...(body.question !== undefined && { question: body.question }),
        ...(body.answer !== undefined && { answer: body.answer }),
        ...(body.order !== undefined && { order: body.order }),
        ...(body.isPublished !== undefined && {
          isPublished: body.isPublished,
        }),
      },
    });
  }

  @Delete('faqs/:id')
  async deleteFaq(@Param('id') id: string) {
    await this.prisma.faq.delete({ where: { id } });
    return { ok: true };
  }

  // ===== 앱 설정 (광고 네트워크) =====
  @Get('app-settings')
  async getAppSettings() {
    return this.appSettings.get();
  }

  @Patch('app-settings')
  async updateAppSettings(@Body() body: { adNetwork?: unknown }) {
    return this.appSettings.setAdNetwork(body?.adNetwork);
  }

  // ===== AI 크롤러 유입 =====
  @Get('crawler-visits')
  async crawlerVisitSummary(@Query('days') days?: string) {
    const parsed = Number(days);
    const window =
      Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 365) : 30;
    return this.crawlerVisits.summary(window);
  }

  // ===== Nursing Room Reports =====
  @Get('nursing-rooms')
  async listNursingRooms(@Query('status') status?: string) {
    const where = status ? { status: status as any } : {};
    const items = await this.prisma.nursingRoomReport.findMany({
      where,
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    });
    return { items };
  }

  @Post('nursing-rooms')
  async createNursingRoom(@Body() body: any) {
    return this.prisma.nursingRoomReport.create({
      data: {
        name: body.name,
        type: body.type ?? '기타',
        sido: body.sido,
        sigungu: body.sigungu ?? null,
        roadAddress: body.roadAddress,
        detailLocation: body.detailLocation ?? null,
        tel: body.tel ?? null,
        dadAvailable: body.dadAvailable ?? false,
        facilities: Array.isArray(body.facilities) ? body.facilities : [],
        openHours: body.openHours ?? null,
        notes: body.notes ?? null,
        reporterName: body.reporterName ?? null,
        lat: typeof body.lat === 'number' ? body.lat : null,
        lng: typeof body.lng === 'number' ? body.lng : null,
        status: body.status ?? 'APPROVED',
      },
    });
  }

  @Patch('nursing-rooms/:id')
  async updateNursingRoom(@Param('id') id: string, @Body() body: any) {
    return this.prisma.nursingRoomReport.update({
      where: { id },
      data: {
        ...(body.name !== undefined && { name: body.name }),
        ...(body.type !== undefined && { type: body.type }),
        ...(body.sido !== undefined && { sido: body.sido }),
        ...(body.sigungu !== undefined && { sigungu: body.sigungu }),
        ...(body.roadAddress !== undefined && {
          roadAddress: body.roadAddress,
        }),
        ...(body.detailLocation !== undefined && {
          detailLocation: body.detailLocation,
        }),
        ...(body.tel !== undefined && { tel: body.tel }),
        ...(body.dadAvailable !== undefined && {
          dadAvailable: body.dadAvailable,
        }),
        ...(body.facilities !== undefined && { facilities: body.facilities }),
        ...(body.openHours !== undefined && { openHours: body.openHours }),
        ...(body.notes !== undefined && { notes: body.notes }),
        ...(body.reporterName !== undefined && {
          reporterName: body.reporterName,
        }),
        ...(body.lat !== undefined && { lat: body.lat }),
        ...(body.lng !== undefined && { lng: body.lng }),
        ...(body.status !== undefined && { status: body.status }),
      },
    });
  }

  @Delete('nursing-rooms/:id')
  async deleteNursingRoom(@Param('id') id: string) {
    await this.prisma.nursingRoomReport.delete({ where: { id } });
    return { ok: true };
  }

  // ===== Temperament =====
  @Get('temperament/questions')
  temperamentQuestions(@Query('ageGroup') ageGroup?: string) {
    const ag = (ageGroup as AgeGroup) || 'after_first';
    if (!VALID_AGE_GROUPS.includes(ag)) {
      throw new BadRequestException('유효하지 않은 ageGroup');
    }
    const dimMap = new Map(DIMENSIONS.map((d) => [d.key, d.label]));
    return {
      ageGroups: VALID_AGE_GROUPS.map((k) => ({
        key: k,
        label: AGE_GROUP_LABELS[k],
      })),
      ageGroup: ag,
      ageGroupLabel: AGE_GROUP_LABELS[ag],
      dimensions: DIMENSIONS,
      scale: SCALE,
      notice: NOTICE,
      questions: getQuestions(ag).map((q) => ({
        id: q.id,
        questionNo: q.questionNo,
        dimension: q.dimension,
        dimensionLabel: dimMap.get(q.dimension)!,
        text: q.text,
      })),
    };
  }

  @Get('temperament/results')
  temperamentResults(@Query('emotion') emotionStr?: string): any {
    const emotionModifier = emotionStr === '1' || emotionStr === 'true';
    return {
      dimensions: DIMENSIONS,
      scale: SCALE,
      emotionModifier,
      results: PRIMARY_TYPES.map(({ type, label }) => {
        const scores = buildPreviewScores(type, emotionModifier);
        const summary = buildSummary(type, label, emotionModifier);
        const freeContent = buildFreeContentByType(type);
        const paidContent = buildPaidContent(scores, type);
        return {
          primaryType: type,
          primaryTypeLabel: label,
          scores,
          summary,
          freeContent,
          paidContent,
        };
      }),
    };
  }
}
