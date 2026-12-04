"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import {
  actorDepth,
  actorSprite,
  createActor,
  createProp,
  propDepth,
  updateActor,
  updateWorld,
  type Prop,
  type World,
} from "../modeling/babyActor";
import { BEHAVIORS, type Affordance, type Behavior } from "../modeling/babySprite";
import {
  analyzeSprite,
  ART,
  drawPreviewRoom,
  floorPoint,
  ISO_HH,
  ISO_HW,
  ISO_N,
  ROOM,
  ROOM_H,
  ROOM_W,
  textureFrom,
  type Pt,
} from "./isoPreview";

/**
 * 아이템을 앱 방에 놓았을 때의 미리보기.
 *
 * 앱 홈(PixelScreen)과 같은 규칙으로 그린다 — 쿼터뷰 방(벽 두 면·바닥 마름모, isoPreview), 도트 그림 그대로 찍기
 * (그림 픽셀 ART개 = 방 픽셀 1개), 바닥 가구는 발자국 앞 꼭짓점(기준점)을 바닥 격자 점에, 벽에 거는 것은 왼쪽 벽에 건다.
 * 기준점·발자국은 저장할 때와 같은 방법(analyzeSprite)으로 그림에서 바로 읽는다.
 * 아기 행동은 앱과 같은 엔진(babyActor)을 돌리되, 다니는 범위는 바닥 마름모 안쪽 사각형으로 잡는다.
 * 앱 규칙이 바뀌면 여기도 같이 맞춰야 한다.
 */

/** 캔버스 배율 — 그림 픽셀 하나가 캔버스 픽셀 하나(방 픽셀 하나 = 2) */
const S = ART;
/** 아기가 다니는 범위 — 바닥 마름모 안쪽 사각형(가로 ±112, 세로는 그 폭에서 마름모 안에 드는 만큼) */
const WALK = {
  x0: ROOM.cx - 112,
  x1: ROOM.cx + 112,
  y0: ROOM.back.y + ISO_N * ISO_HH - 40,
  y1: ROOM.back.y + ISO_N * ISO_HH + 40,
};

/** DB 쓰임새 → 엔진 쓰임새. 앱 PixelScreen 의 AFFORDANCE_OF 와 같다. */
const AFFORDANCE_OF: Record<string, Affordance> = {
  HOLD: "hold",
  SOFT_FLOOR: "soft",
  BALL: "ball",
  PUSH_WALKER: "walker",
  PLAY: "play",
  SLEEP: "bed",
  SEAT: "seat",
  SLIDE: "slide",
};
/** 쓰임새를 비워 뒀을 때 앱이 분류로 짐작하는 값. 앱 PixelScreen 의 CATEGORY_AFFORDANCE 와 같다. */
const CATEGORY_AFFORDANCE: Partial<Record<string, Affordance[]>> = {
  FURNITURE: ["hold"],
  BED: ["hold", "bed"],
  RUG: ["soft"],
  TOY: ["play"],
};

/**
 * 그 쓰임새로 나오는 행동 — 꼭 있어야 하는 행동(needs)을 앞에, 그 위에서 하는 행동(boost)을 뒤에 둔다.
 * 앞의 것이 이 아이템만의 행동이라 미리보기를 열면 그걸 먼저 보여 준다.
 */
function behaviorsFor(aff: Affordance[]): Behavior[] {
  const needs = BEHAVIORS.filter((b) => b.needs && aff.includes(b.needs));
  const boost = BEHAVIORS.filter((b) => !needs.includes(b) && b.boost && aff.includes(b.boost));
  return [...needs, ...boost];
}

/** 그 행동을 보기 좋은 개월. 가장 흔한 개월로 맞추되, 아이템까지 가려면 기어야 하므로 6개월 밑으로는 내리지 않는다. */
const monthsFor = (b: Behavior) => Math.max(b.typical, b.from, b.needs && b.needs !== "bed" ? 6 : 0);

type Facing = "FRONT" | "SIDE";

type Props = {
  category: string;
  surface: string;
  imageUrl: string;
  /** 오른쪽을 보는 그림. 기준점·발자국은 이 그림에서 따로 읽는다. */
  sideImageUrl?: string;
  /** 어드민에서 고른 쓰임새(DB 값). 비우면 분류로 짐작한다. */
  affordances: string[];
  /** 도트 그림인가. 예전 그림(false)은 앱에 보이지 않아 미리보기에도 그리지 않는다. */
  pixelArt?: boolean;
  /** 바닥 가구가 차지하는 바닥 칸(어드민에서 정한 값). 없으면 그림 윤곽에서 읽는다. */
  footW?: number;
  footD?: number;
};

type Geo = { anchorX: number | null; anchorY: number | null; footW: number | null; footD: number | null };

export default function RoomItemPreview({
  category,
  surface,
  imageUrl: frontUrl,
  sideImageUrl = "",
  affordances,
  pixelArt = true,
  footW,
  footD,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [failed, setFailed] = useState(false);
  const [flip, setFlip] = useState(false);
  const [facing, setFacing] = useState<Facing>("FRONT");
  // 오른쪽 그림을 새로 올리면 그 그림을 바로 보여 준다(돌리기를 누르지 않아도)
  const [seenSide, setSeenSide] = useState(sideImageUrl);
  if (sideImageUrl !== seenSide) {
    setSeenSide(sideImageUrl);
    setFacing(sideImageUrl ? "SIDE" : "FRONT");
  }

  // 앱 꾸미기의 돌리기 버튼과 같다 — 쿼터뷰라 왼쪽 ↔ 오른쪽 두 방향뿐이다. 오른쪽 그림이 없으면 돌리지 않는다.
  const turns = useMemo<Facing[]>(() => (sideImageUrl ? ["FRONT", "SIDE"] : ["FRONT"]), [sideImageUrl]);
  // 오른쪽 그림을 지우면 왼쪽으로 본다
  const now: Facing = facing === "SIDE" && !sideImageUrl ? "FRONT" : facing;
  const rotate = () => setFacing(now === "SIDE" ? "FRONT" : "SIDE");
  const side = now === "SIDE";
  const imageUrl = side ? sideImageUrl : frontUrl;
  const facingLabel = side ? "오른쪽" : "왼쪽";
  // 그림에서 읽은 기준점·발자국 — 저장할 때와 같은 방법으로 지금 방향의 그림에서 바로 읽는다
  const [geo, setGeo] = useState<Geo | null>(null);
  const [withBaby, setWithBaby] = useState(true);
  // null 은 아직 안 고름 — 아이템만의 행동을 골라 둔다. "" 는 '자유롭게'를 직접 고른 것.
  const [behaviorId, setBehaviorId] = useState<string | null>(null);
  const [months, setMonths] = useState(12);

  useEffect(() => {
    setImg(null);
    setFailed(false);
    if (!imageUrl) return;
    const el = new Image();
    // 벽지·바닥재 무늬를 픽셀로 읽어야 해서 CORS 로 받는다
    el.crossOrigin = "anonymous";
    el.onload = () => setImg(el);
    el.onerror = () => setFailed(true);
    el.src = imageUrl;
    return () => {
      el.onload = el.onerror = null;
    };
  }, [imageUrl]);

  const surfaceFill = category === "WALLPAPER" || category === "FLOORING";
  const wallItem = category === "WINDOW" || surface === "WALL";

  useEffect(() => {
    setGeo(null);
    if (!imageUrl || surfaceFill || !pixelArt) return;
    let alive = true;
    analyzeSprite(imageUrl, wallItem ? "WALL" : "FLOOR").then((g) => {
      if (alive && g) setGeo(g);
    });
    return () => {
      alive = false;
    };
  }, [imageUrl, surfaceFill, pixelArt, wallItem]);

  // 벽지·바닥재 — 도트 무늬를 앱처럼 벽 두 면 / 바닥에 1:1 로 깐다
  const texture = useMemo(() => (surfaceFill && pixelArt && img ? textureFrom(img) : null), [surfaceFill, pixelArt, img]);
  const affKey = affordances.join(",");
  const aff = useMemo<Affordance[]>(() => {
    if (surfaceFill) return [];
    const picked = affKey ? affKey.split(",").map((a) => AFFORDANCE_OF[a]).filter(Boolean) : [];
    return picked.length ? picked : (CATEGORY_AFFORDANCE[category] ?? []);
  }, [affKey, category, surfaceFill]);
  const options = useMemo(() => behaviorsFor(aff), [aff]);
  const behavior = options.find((b) => b.id === behaviorId) ?? null;

  // 처음 열 때나 쓰임새가 바뀌어 고른 행동이 사라지면, 이 아이템만의 첫 행동을 바로 보여 준다
  useEffect(() => {
    if (behaviorId === "") return;
    if (behaviorId && options.some((b) => b.id === behaviorId)) return;
    const first = options[0];
    setBehaviorId(first?.id ?? null);
    if (first) setMonths(monthsFor(first));
  }, [options, behaviorId]);

  const pickBehavior = (id: string) => {
    setBehaviorId(id);
    const b = options.find((o) => o.id === id);
    if (b) setMonths(monthsFor(b));
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!ctx) return;

    // 그림을 놓을 자리 — 앱에서 새로 놓을 때처럼 바닥 가구는 바닥 한가운데, 벽에 거는 것은 왼쪽 벽 가운데쯤.
    // 뒤집으면 바닥 가구는 발자국 가로·세로가 바뀌고, 벽에 거는 것은 오른쪽 벽으로 옮겨 그림을 뒤집는다.
    const ready = !surfaceFill && pixelArt && img && geo && geo.anchorX != null && geo.anchorY != null;
    // 어드민에서 정한 바닥 칸이 있으면 그걸, 없으면 그림 윤곽에서 읽은 값
    // 어드민 값은 왼쪽 그림 기준이라 오른쪽 그림(옆으로 돌린 것)이면 가로·세로를 바꾼다
    const footW0 = (side ? footD : footW) ?? geo?.footW ?? 1;
    const footD0 = (side ? footW : footD) ?? geo?.footD ?? 1;
    const fw = flip ? footD0 : footW0;
    const fd = flip ? footW0 : footD0;
    let anchor: Pt;
    if (wallItem) {
      const x = ROOM.cx + (flip ? 60 : -60);
      anchor = { x, y: ROOM.back.y + Math.abs(x - ROOM.cx) / 2 - 20 };
    } else {
      anchor = floorPoint(Math.round(ISO_N / 2 + fw / 2), Math.round(ISO_N / 2 + fd / 2));
    }
    // 발자국 마름모 — 앞 꼭짓점에서 왼쪽 위로 fw 칸, 오른쪽 위로 fd 칸
    const foot = {
      front: anchor,
      left: { x: anchor.x - fw * ISO_HW, y: anchor.y - fw * ISO_HH },
      right: { x: anchor.x + fd * ISO_HW, y: anchor.y - fd * ISO_HH },
      back: { x: anchor.x + (fd - fw) * ISO_HW, y: anchor.y - (fw + fd) * ISO_HH },
    };
    const drawW = img ? img.naturalWidth / ART : 0;
    const drawH = img ? img.naturalHeight / ART : 0;
    const ax = ready ? (flip ? img!.naturalWidth - geo!.anchorX! : geo!.anchorX!) / ART : 0;
    const ay = ready ? geo!.anchorY! / ART : 0;
    const left = anchor.x - ax;
    const top = anchor.y - ay;

    // 앱 PixelScreen.syncWorld 와 같은 규칙으로 아기 세계를 만든다
    const world: World = { bounds: WALK, spots: [], props: [], novel: new Set(), night: false };
    let prop: Prop | null = null;
    // 벽에 건 것은 아기가 쓰지 않는다
    const usable = !!ready && !wallItem && aff.length > 0;
    if (usable) {
      if (aff.includes("ball") || aff.includes("walker")) {
        prop = createProp("item", aff.includes("ball") ? "ball" : "walker", anchor.x, anchor.y);
        world.props.push(prop);
      } else {
        const spot = {
          id: "item",
          aff,
          // 아기가 쓰는 자리는 발자국(바닥에 닿는 칸)
          x0: Math.max(foot.left.x, WALK.x0),
          x1: Math.min(foot.right.x, WALK.x1),
          y0: Math.max(foot.back.y, WALK.y0),
          y1: Math.min(foot.front.y, WALK.y1),
          // 침대·의자·미끄럼틀은 그림 전체로 눕는/앉는/타는 자리를 잡는다. 반전하면 방향도 바뀐다.
          box: { x0: left, x1: left + drawW, y0: top, y1: top + drawH },
          flip,
          side,
        };
        if (spot.x1 - spot.x0 >= 8) world.spots.push(spot);
      }
      world.novel.add("item");
    }

    // 아이템 바로 앞에서 시작한다 — 멀리서 출발하면 아이템까지 가는 데 시간을 다 쓴다
    const startX = Math.min(Math.max(anchor.x + 12, WALK.x0), WALK.x1);
    const startY = Math.min(Math.max(anchor.y + 6, WALK.y0), WALK.y1);
    const baby = withBaby ? createActor(months, "female", startX, startY, performance.now()) : null;
    if (baby && behavior) baby.only = behavior.id;

    const roomKey = `${texture ? imageUrl : "-"}|${category}`;
    const draw = () => {
      ctx.setTransform(S, 0, 0, S, 0, 0);
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, ROOM_W, ROOM_H);
      drawPreviewRoom(
        ctx,
        category === "WALLPAPER" ? texture : null,
        category === "FLOORING" ? texture : null,
        roomKey,
      );

      const layers: { depth: number; draw: () => void }[] = [];

      if (ready && !wallItem && !prop) {
        // 차지하는 바닥 칸(발자국) — 그림이 칸에 맞는지 보이게. 가구보다 먼저(바닥 높이) 그린다.
        ctx.strokeStyle = "rgba(48,120,201,.8)";
        ctx.lineWidth = 1 / S;
        ctx.setLineDash([2 / S, 2 / S]);
        ctx.beginPath();
        ctx.moveTo(foot.front.x, foot.front.y);
        ctx.lineTo(foot.left.x, foot.left.y);
        ctx.lineTo(foot.back.x, foot.back.y);
        ctx.lineTo(foot.right.x, foot.right.y);
        ctx.closePath();
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (prop) {
        // 공·보행기는 놓인 자리가 아니라 지금 굴러간 자리에 그린다
        const pr = prop;
        const pflip = pr.flip !== flip;
        const pax = (pflip ? img!.naturalWidth - geo!.anchorX! : geo!.anchorX!) / ART;
        layers.push({
          depth: propDepth(pr),
          draw: () => drawFlipped(ctx, img!, pr.x - pax, pr.y - ay, drawW, drawH, pflip),
        });
      } else if (ready) {
        layers.push({
          // 러그는 밟고 지나가는 것이라 항상 맨 아래, 바닥 가구는 발자국 앞 꼭짓점이 앞뒤 기준
          depth: category === "RUG" ? -Infinity : wallItem ? -1 : anchor.y,
          // 오른쪽 벽에 건 것은 왼쪽 벽용 그림을 뒤집는다
          draw: () => drawFlipped(ctx, img!, left, top, drawW, drawH, flip),
        });
      }

      if (baby) {
        const sp = actorSprite(baby);
        layers.push({
          depth: actorDepth(baby),
          draw: () => drawFlipped(ctx, sp.img, sp.left, sp.top, sp.width, sp.img.height, sp.flip),
        });
      }

      layers.sort((a, b) => a.depth - b.depth);
      for (const l of layers) l.draw();
    };

    let prev = performance.now();
    if (baby) updateActor(baby, prev, 0, world);
    draw();
    let raf = 0;
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - prev) / 1000);
      prev = now;
      updateWorld(world, dt);
      if (baby) updateActor(baby, now, dt, world);
      draw();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [img, geo, texture, imageUrl, category, wallItem, pixelArt, flip, side, withBaby, surfaceFill, aff, behavior, months, footW, footD]);

  const note = failed
    ? "이미지를 불러오지 못했습니다."
    : !pixelArt
      ? "예전 방식 그림이라 앱에 보이지 않습니다. 도트 그림을 올리면 여기와 앱에 나타납니다."
      : surfaceFill
        ? "도트 무늬가 앱처럼 벽 두 면(벽지) / 바닥(바닥재)에 1:1 로 깔립니다."
        : img && !geo
          ? "그림에서 기준점을 읽는 중입니다."
          : wallItem
            ? "왼쪽 벽에 건 모습입니다. 뒤집으면 오른쪽 벽에 겁니다."
            : !aff.length
              ? "쓰임새가 없어 아기가 이 아이템을 쓰지 않습니다. 점선은 차지하는 바닥 칸입니다."
              : behavior
                ? "점선은 차지하는 바닥 칸입니다."
                : `${months}개월 아기가 앱처럼 행동을 고릅니다. 이 아이템을 쓰는 행동이 더 자주 나옵니다.`;

  return (
    <div className="w-full space-y-2">
      <Label>앱 미리보기</Label>
      <canvas
        ref={canvasRef}
        width={Math.round(ROOM_W * S)}
        height={Math.round(ROOM_H * S)}
        className="block h-auto w-full rounded-lg bg-[#F4F5F6] ring-1 ring-border"
        style={{ aspectRatio: `${ROOM_W} / ${ROOM_H}`, imageRendering: "pixelated" }}
      />

      {withBaby && options.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap gap-1">
            <BehaviorChip on={!behavior} onClick={() => setBehaviorId("")}>
              자유롭게
            </BehaviorChip>
            {options.map((b) => (
              <BehaviorChip key={b.id} on={behavior?.id === b.id} onClick={() => pickBehavior(b.id)}>
                {b.label}
              </BehaviorChip>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="range"
              min={0}
              max={24}
              value={months}
              onChange={(e) => setMonths(Number(e.target.value))}
              className="flex-1"
              aria-label="아기 개월수"
            />
            <span className="w-12 text-right text-xs tabular-nums">{months}개월</span>
          </div>
        </div>
      )}

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={rotate}
          disabled={surfaceFill || turns.length < 2}
          aria-label="방향 돌리기"
          title="방향 돌리기"
          className="flex h-7 w-7 items-center justify-center rounded-md border border-input text-sm hover:bg-accent disabled:opacity-40 disabled:hover:bg-transparent"
        >
          <span aria-hidden>↻</span>
        </button>
        <button
          type="button"
          onClick={() => setFlip((v) => !v)}
          disabled={surfaceFill}
          aria-label="좌우 뒤집기"
          aria-pressed={flip}
          title="좌우 뒤집기"
          className={`flex h-7 w-7 items-center justify-center rounded-md border text-sm disabled:opacity-40 ${
            flip ? "border-primary bg-primary text-primary-foreground" : "border-input hover:bg-accent"
          }`}
        >
          <span aria-hidden>⇄</span>
        </button>
        {!surfaceFill && <span className="text-xs text-muted-foreground">{facingLabel}</span>}
        <div className="ml-auto flex items-center gap-2">
          <Switch id="previewBaby" checked={withBaby} onCheckedChange={setWithBaby} />
          <Label htmlFor="previewBaby" className="text-xs">아기</Label>
        </div>
      </div>
      {note && <p className="text-[11px] text-muted-foreground">{note}</p>}
    </div>
  );
}

function BehaviorChip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full border px-2 py-0.5 text-[11px] ${
        on ? "border-primary bg-primary text-primary-foreground" : "border-input text-muted-foreground hover:bg-accent"
      }`}
    >
      {children}
    </button>
  );
}

function drawFlipped(
  ctx: CanvasRenderingContext2D,
  img: CanvasImageSource,
  left: number,
  top: number,
  width: number,
  height: number,
  flip: boolean,
) {
  if (!flip) {
    ctx.drawImage(img, left, top, width, height);
    return;
  }
  ctx.save();
  ctx.translate(left + width, top);
  ctx.scale(-1, 1);
  ctx.drawImage(img, 0, 0, width, height);
  ctx.restore();
}
