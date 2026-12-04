-- 가족 방을 셀 여러 개로 늘린다. 지금 있는 방은 첫 셀 (0, 0) 이 된다.
ALTER TABLE "rooms" ADD COLUMN "cellX" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "rooms" ADD COLUMN "cellY" INTEGER NOT NULL DEFAULT 0;

DROP INDEX "rooms_groupId_key";
CREATE INDEX "rooms_groupId_idx" ON "rooms"("groupId");
CREATE UNIQUE INDEX "rooms_groupId_cellX_cellY_key" ON "rooms"("groupId", "cellX", "cellY");

-- 메인 방 — 아이들이 지내고 먼저 보이는 방. 지금 있는 방이 메인이다.
ALTER TABLE "rooms" ADD COLUMN "isMain" BOOLEAN NOT NULL DEFAULT false;
UPDATE "rooms" SET "isMain" = true WHERE "cellX" = 0 AND "cellY" = 0;
