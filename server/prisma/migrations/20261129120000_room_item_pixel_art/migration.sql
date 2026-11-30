-- 쿼터뷰 도트 그림(하보 방식) 아이템 — 1:1 로 찍고 발자국·기준점으로 놓는다
ALTER TABLE "room_items" ADD COLUMN "pixelArt" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "room_items" ADD COLUMN "footW" INTEGER;
ALTER TABLE "room_items" ADD COLUMN "footD" INTEGER;
ALTER TABLE "room_items" ADD COLUMN "anchorX" INTEGER;
ALTER TABLE "room_items" ADD COLUMN "anchorY" INTEGER;
