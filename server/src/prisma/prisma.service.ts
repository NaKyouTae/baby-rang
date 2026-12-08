import {
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import {
  decryptDeep,
  encryptUserData,
  loadFieldKeys,
  rewriteUserWhere,
} from './field-crypto';

const ENC_PREFIX = 'enc:v1:';

/**
 * 회원 연락처 암호화를 모든 조회·쓰기에 끼운다.
 * 쓰기는 회원(User) 데이터만 암호화하고, 읽기는 어느 모델로 조회했든 딸려 온 회원까지 푼다.
 */
const fieldCrypto = Prisma.defineExtension({
  name: 'field-crypto',
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        if (model === 'User') {
          const a = args as Record<string, unknown>;
          if ('data' in a) a.data = encryptUserData(a.data);
          if (operation === 'upsert') {
            a.create = encryptUserData(a.create);
            a.update = encryptUserData(a.update);
          }
          if ('where' in a) a.where = rewriteUserWhere(a.where);
        }
        return decryptDeep(await query(args));
      },
    },
  },
});

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PrismaService.name);

  constructor() {
    loadFieldKeys();
    const pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
    });
    const adapter = new PrismaPg(pool);
    // 전화번호 검색값은 찾을 때만 쓰고 응답으로는 내보내지 않는다.
    super({ adapter, omit: { user: { phoneHash: true } } });
    // 확장한 클라이언트를 주입 대상으로 돌려준다. 타입은 그대로라 쓰는 쪽은 바뀔 게 없다.
    return this.$extends(fieldCrypto) as unknown as this;
  }

  async onModuleInit() {
    await this.$connect();
    await this.encryptLegacyContacts();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }

  /**
   * 암호화 도입 전에 평문으로 들어간 연락처를 암호문으로 바꾼다.
   * 기동할 때마다 돌지만 남은 평문이 없으면 조회 한 번으로 끝난다.
   */
  private async encryptLegacyContacts() {
    const plain = await this.user.findMany({
      where: {
        OR: [
          { phone: { not: null }, NOT: { phone: { startsWith: ENC_PREFIX } } },
          { email: { not: null }, NOT: { email: { startsWith: ENC_PREFIX } } },
        ],
      },
      select: { id: true, phone: true, email: true },
    });
    if (plain.length === 0) return;
    for (const u of plain) {
      // 쓰기 확장이 암호화와 전화번호 검색값을 채운다.
      await this.user.update({
        where: { id: u.id },
        data: { phone: u.phone, email: u.email },
      });
    }
    this.logger.log(`평문 연락처 ${plain.length}명을 암호화했다.`);
  }
}
