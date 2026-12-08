-- 회원 전화번호·이메일을 암호문으로 두면서, 전화번호 검색용 HMAC 값을 둔다.
-- 기존 평문은 서버가 기동하면서 암호문으로 바꾸고 이 값을 채운다(PrismaService.encryptLegacyContacts).
ALTER TABLE "users" ADD COLUMN "phoneHash" TEXT;

CREATE INDEX "users_phoneHash_idx" ON "users"("phoneHash");
