-- 방을 아이 단위에서 가족(그룹) 단위로 바꾼다.
-- 아이가 여럿인 가족은 아이마다 방이 있었다. 가장 최근에 꾸민 방 하나만 남기고 나머지는 지운다
-- (가구 배치는 방과 함께 지워진다. 산 아이템은 그룹 보유라 그대로 남는다).

ALTER TABLE "rooms" ADD COLUMN "groupId" TEXT;

UPDATE "rooms" r
SET "groupId" = c."groupId"
FROM "children" c
WHERE c."id" = r."childId";

DELETE FROM "rooms" r
USING "rooms" newer
WHERE r."groupId" = newer."groupId"
  AND (newer."updatedAt", newer."id") > (r."updatedAt", r."id");

ALTER TABLE "rooms" DROP CONSTRAINT "rooms_childId_fkey";
DROP INDEX "rooms_childId_key";
ALTER TABLE "rooms" DROP COLUMN "childId";

ALTER TABLE "rooms" ALTER COLUMN "groupId" SET NOT NULL;
CREATE UNIQUE INDEX "rooms_groupId_key" ON "rooms"("groupId");
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_groupId_fkey"
    FOREIGN KEY ("groupId") REFERENCES "groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;
