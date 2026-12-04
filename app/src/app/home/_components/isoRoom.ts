/**
 * 쿼터뷰(아이소메트릭) 방의 모양 — 바닥 마름모 12×12 칸과 왼쪽·오른쪽 벽.
 *
 * 좌표는 모두 방 픽셀(캔버스 좌표)이다. 아기·엄마·가구는 예전처럼 화면 좌표로 움직이고,
 * 이 모듈은 "바닥 마름모 안인가 / 격자 점이 어디인가 / 벽 어디에 붙는가"만 알려 준다.
 * 방은 무대(tiles.ts 의 VIEW_W × VIEW_H)에서 늘 같은 자리에 그린다 — 기기마다 바닥 위치가 다르면
 * 저장해 둔 가구가 바닥 밖으로 밀려 보인다.
 *
 * 칸 하나는 가로 32 × 세로 16 (2:1). 벽 그림·바닥 그림·창문 그림도 이 비율(기울기 0.5, 약 26.6°)로 맞춘다.
 * 비율은 하보를 따른다 — 칸 64×32(그림 픽셀). 벽은 하보(칸 세로 3.6줄)보다 높은 8줄로 둬 방이 아늑해 보이게 한다.
 * 방(바닥 폭 384)은 화면보다 클 수 있어 PixelScreen 이 카메라로 확대·축소하고 끌어 옮긴다.
 */

import { ROOM_W, TILE } from './tiles';

/**
 * 도트 그림 해상도 — 방 픽셀 1개에 그림 픽셀이 몇 개 들어가는가.
 * 벽·바닥·도트 가구·아기·엄마 모두 하보 기본 배율(칸 64×32)로 그린다.
 * 그림 픽셀이 기기 픽셀 정수 개에 맞도록 PixelScreen 이 확대 단계를 고른다.
 */
export const ART = 2;

/** 바닥 한 변의 칸 수 */
export const ISO_N = 12;
/** 칸의 가로 절반·세로 절반(방 픽셀) */
export const ISO_HW = 16;
export const ISO_HH = 8;
/** 벽 높이(방 픽셀) — 칸 세로 8줄(그림 256px). 하보 벽(3.6줄)보다 높게 둔다. ISO_HH 의 배수여야 한다. */
export const WALL_H = 128;
export const WALL_ROW = ISO_HH * 2;
/**
 * 바닥 마름모 맨 뒤 꼭짓점(두 벽이 만나는 모서리 아래)의 y. 방은 세계(WORLD_W × WORLD_H) 안 늘 같은 자리에 있고,
 * 화면 어디에 보일지는 카메라가 정한다. 위로 키 큰 가구를 뒤 모서리에 둬도 칸 좌표가 0 아래로 내려가지 않게 여유를 둔다.
 */
export const ISO_BACK_Y = 152;
/** 캔버스 안에서 방(12칸)이 시작하는 x — 칸 좌표 0. 방 가운데(벽 모서리)가 세계 가운데에 온다. */
export const ROOM_OFFSET_X = 112;
/** 방을 담는 세계(방 픽셀). 카메라는 이 안을 본다. */
export const WORLD_W = 2 * (ROOM_OFFSET_X + ROOM_W / 2);
export const WORLD_H = 432;

export type Pt = { x: number; y: number };

export interface IsoRoom {
  /** 방 가운데 x(벽 모서리) */
  cx: number;
  /** 바닥 뒤·왼쪽·오른쪽·앞 꼭짓점 */
  back: Pt;
  left: Pt;
  right: Pt;
  front: Pt;
}

/** offsetX 는 캔버스 안에서 방(12칸, 192px)이 시작하는 x. 방 가운데가 화면 가운데에 온다. */
export function isoRoom(offsetX: number): IsoRoom {
  const cx = offsetX + ROOM_W / 2;
  const by = ISO_BACK_Y;
  const half = ISO_N * ISO_HW;
  const depth = ISO_N * ISO_HH;
  return {
    cx,
    back: { x: cx, y: by },
    left: { x: cx - half, y: by + depth },
    right: { x: cx + half, y: by + depth },
    front: { x: cx, y: by + depth * 2 },
  };
}

/* ------------------------------------------------------------------ 셀(가족의 방 여러 개) */

/**
 * 가족의 방은 셀 여러 개를 벌집처럼 붙인 것이다. 셀마다 벽·바닥·가구가 따로인 방이다.
 * 방 하나(바닥 마름모 + 뒤쪽 두 벽)의 윤곽은 위가 뾰족한 육각형이다 —
 *   벽 꼭대기 모서리(위) · 두 벽 바깥 위 끝 · 두 벽 바깥 아래 끝 · 바닥 앞 꼭짓점(아래).
 * 이 육각형끼리 변을 맞대 붙이면 방끼리 겹치지 않는다. 지금 보는 방은 늘 세계의 같은 자리(isoRoom)에 두고
 * 다른 방은 셀 거리만큼 옮겨 그 둘레에 그린다.
 * 셀 좌표는 육각 격자의 축 좌표(q, r) — q 는 오른쪽, r 은 오른쪽 아래 줄. 이웃은 여섯이다.
 * 이웃 방 사이는 CELL_GAP 만큼 띄운다 — 벽 두께·바닥 판이 닿지 않고 방이 하나씩 떨어져 보이게.
 */
export const CELL_GAP = 16;
/** 육각형 폭(바닥 폭)과, 한 줄 아래로 내려갈 때 세로 거리(벽 높이 + 바닥 깊이의 절반 + 틈) */
const HEX_W = ISO_N * ISO_HW * 2;
const ROW_DX = (HEX_W + CELL_GAP) / 2;
const ROW_DY = WALL_H + ISO_N * ISO_HH + 14;
/** 가족이 가질 수 있는 방 수. 서버(rooms.service MAX_CELLS)와 같다. */
export const MAX_CELLS = 9;
/** 육각 격자의 여섯 이웃 */
export const HEX_NEIGHBORS: [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, -1],
  [-1, 1],
];

export type CellPos = { x: number; y: number };

/** 지금 보는 방에서 셀 (dq, dr) 만큼 떨어진 방까지의 거리(방 픽셀) */
export function cellOffset(dq: number, dr: number): Pt {
  return { x: (2 * dq + dr) * ROW_DX, y: dr * ROW_DY };
}

/** 지금 보는 방에서 셀 (dq, dr) 만큼 떨어진 방의 isoRoom */
export function cellRoom(r: IsoRoom, dq: number, dr: number): IsoRoom {
  const o = cellOffset(dq, dr);
  const at = (p: Pt) => ({ x: p.x + o.x, y: p.y + o.y });
  return { cx: r.cx + o.x, back: at(r.back), left: at(r.left), right: at(r.right), front: at(r.front) };
}

/** 방을 붙일 수 있는 빈 자리 — 이미 있는 방과 한 변을 맞대는 셀 */
export function openCells(cells: CellPos[]): CellPos[] {
  if (cells.length >= MAX_CELLS) return [];
  const key = (c: CellPos) => `${c.x},${c.y}`;
  const taken = new Set(cells.map(key));
  const out = new Map<string, CellPos>();
  for (const c of cells) {
    for (const [dq, dr] of HEX_NEIGHBORS) {
      const n = { x: c.x + dq, y: c.y + dr };
      // 서버가 받는 셀 거리(MAX_CELL_COORD = 4)를 넘지 않게
      if (Math.abs(n.x) > 4 || Math.abs(n.y) > 4 || taken.has(key(n))) continue;
      out.set(key(n), n);
    }
  }
  return [...out.values()];
}

/** 방 육각형의 꼭짓점 — 위부터 시계 방향 */
export function roomHex(r: IsoRoom): Pt[] {
  const top = r.back.y - WALL_H;
  return [
    { x: r.cx, y: top },
    { x: r.right.x, y: r.right.y - WALL_H },
    r.right,
    r.front,
    r.left,
    { x: r.left.x, y: r.left.y - WALL_H },
  ];
}

/** 그 지점이 방(바닥 마름모, walls 면 벽까지)을 누른 것인가 */
export function hitsRoom(r: IsoRoom, x: number, y: number, walls: boolean) {
  if (diamondNorm(r, x, y) <= 1) return true;
  if (!walls || Math.abs(x - r.cx) > ISO_N * ISO_HW) return false;
  const base = wallBaseY(r, x);
  return y <= base && y >= base - WALL_H;
}

/** 바닥 격자 점(i: 오른쪽 벽을 따라, j: 왼쪽 벽을 따라). 0~ISO_N. */
export function floorPoint(r: IsoRoom, i: number, j: number): Pt {
  return { x: r.cx + ISO_HW * (i - j), y: r.back.y + ISO_HH * (i + j) };
}

/** 그 지점이 바닥 마름모 안에서 얼마나 바깥쪽인가 — 1 이면 테두리, 1 보다 크면 밖 */
function diamondNorm(r: IsoRoom, x: number, y: number) {
  const cy = r.back.y + ISO_N * ISO_HH;
  return Math.abs(x - r.cx) / (ISO_N * ISO_HW) + Math.abs(y - cy) / (ISO_N * ISO_HH);
}

/** 그 x 에서 벽 밑변(바닥과 만나는 선)의 y */
export function wallBaseY(r: IsoRoom, x: number) {
  return r.back.y + Math.abs(x - r.cx) / 2;
}

/** 벽에 거는 아이템인가 — 창문, 그리고 어드민에서 벽(WALL)에 붙이게 한 액자·시계 같은 것 */
export const isWallItem = (p: { category: string; surface?: string | null }) =>
  p.category === 'WINDOW' || p.surface === 'WALL';

/** 그림 아랫변 가운데(바닥에 닿는 점)를 붙일 자리. */
export type Anchor = Pt & { wall?: 'L' | 'R' };

/**
 * 가구가 바닥에 닿는 앞 꼭짓점(x, y)을 가장 가까운 바닥 격자 점에 붙인다.
 * toLeft·toRight 는 앞 꼭짓점에서 그림 왼쪽·오른쪽 끝까지의 가로 거리 — 쿼터뷰 가구는 그 끝이
 * 차지하는 칸의 좌우 꼭짓점이라, 앞 꼭짓점에서 거리의 절반만큼 위에 있다(2:1).
 * 두 꼭짓점이 바닥 마름모 안에 들어오는 점만 쓴다. 그래서 한쪽으로 긴 가구도 벽 밑까지 붙는다.
 * 너무 커서 들어갈 점이 없으면 바닥 한가운데.
 */
export function snapFloor(r: IsoRoom, x: number, y: number, toLeft: number, toRight: number): Anchor {
  let best: Pt | null = null;
  let bestD = Infinity;
  for (let i = 0; i <= ISO_N; i++) {
    for (let j = 0; j <= ISO_N; j++) {
      const p = floorPoint(r, i, j);
      // 가장자리에 조금 걸치는 정도는 봐준다(그림 테두리·반올림)
      if (diamondNorm(r, p.x - toLeft, p.y - toLeft / 2) > 1.03) continue;
      if (diamondNorm(r, p.x + toRight, p.y - toRight / 2) > 1.03) continue;
      if (diamondNorm(r, p.x, p.y) > 1) continue;
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
  }
  return best ?? floorPoint(r, ISO_N / 2, ISO_N / 2);
}

/**
 * 벽에 거는 아이템의 아랫변 가운데를 벽 격자에 붙인다.
 * 가운데 x 가 방 가운데보다 왼쪽이면 왼쪽 벽, 아니면 오른쪽 벽. 가로는 벽 칸 선마다, 세로는 반 줄(ISO_HH)마다.
 * 그림이 모서리를 넘어가거나 벽 위·아래로 삐져나가지 않게 안으로 당긴다.
 */
export function snapWall(r: IsoRoom, x: number, y: number, pw: number, ph: number): Anchor {
  const wall: 'L' | 'R' = x < r.cx ? 'L' : 'R';
  const dir = wall === 'L' ? -1 : 1;
  const span = ISO_N * ISO_HW;
  // 모서리에서 떨어진 가로 거리(칸 선 단위)
  const minD = Math.ceil(pw / 2 / ISO_HW) * ISO_HW;
  const maxD = Math.max(minD, Math.floor((span - pw / 2) / ISO_HW) * ISO_HW);
  const d = Math.min(Math.max(Math.round(Math.abs(x - r.cx) / ISO_HW) * ISO_HW, minD), maxD);
  const ax = r.cx + dir * d;
  const base = wallBaseY(r, ax);
  // 벽 밑변에서 아랫변까지 높이. 기울여 그리면 양 끝이 폭의 1/4 만큼 오르내린다.
  const slack = pw / 4;
  const maxZ = Math.max(0, WALL_H - ph - slack);
  const z = Math.min(Math.max(Math.round((base - y) / ISO_HH) * ISO_HH, Math.min(slack, maxZ)), maxZ);
  return { x: ax, y: base - z, wall };
}

/**
 * 벽에 거는 도트 그림의 기준점(벽에 닿는 아랫변 가운데)을 벽 어디든 붙인다 — 벽 전체가 놓을 수 있는 자리다.
 * ext 는 기준점에서 그림의 실제로 칠해진 끝까지의 거리(방 픽셀): left·right 는 화면 가로, up 은 벽을 따라 위로.
 * 벽 양 끝(모서리·바깥 끝)과 위(천장선)·아래(바닥선)에 딱 닿을 때까지 움직일 수 있다.
 * 가로는 반 칸(ISO_HH)·세로는 반 줄(ISO_HH)마다 붙이고, 끝에서는 남는 만큼 정확히 붙인다.
 */
export function snapWallSprite(
  r: IsoRoom,
  x: number,
  y: number,
  wall: 'L' | 'R',
  ext: { left: number; right: number; up: number },
): Anchor {
  const span = ISO_N * ISO_HW;
  // 벽의 가로 범위 — 왼쪽 벽은 바깥 끝 ~ 모서리, 오른쪽 벽은 모서리 ~ 바깥 끝
  const lo = wall === 'L' ? r.cx - span : r.cx;
  const hi = wall === 'L' ? r.cx : r.cx + span;
  const step = ISO_HH;
  const ax = Math.min(Math.max(Math.round(x / step) * step, lo + ext.left), Math.max(lo + ext.left, hi - ext.right));
  const base = wallBaseY(r, ax);
  const maxZ = Math.max(0, WALL_H - ext.up);
  const z = Math.min(Math.max(Math.round((base - y) / step) * step, 0), maxZ);
  return { x: ax, y: base - z, wall };
}

/** 그림 아랫변 가운데 → 배치 좌표(그림 왼쪽 위, 칸 단위) */
export function anchorToTile(offsetX: number, a: Pt, pw: number, ph: number) {
  return { tileX: (a.x - pw / 2 - offsetX) / TILE, tileY: (a.y - ph) / TILE };
}

/** 아기가 다니는 바닥 — 마름모를 테두리에서 조금 안으로 줄인 것 */
export function walkDiamond(r: IsoRoom) {
  return { cx: r.cx, cy: r.back.y + ISO_N * ISO_HH, rx: ISO_N * ISO_HW - 20, ry: ISO_N * ISO_HH - 10 };
}

/* ------------------------------------------------------------------ 그리기 */

/** 예전 빈 방 그림. 이제 벽·바닥은 코드로 칠해 받을 그림이 없다(가져다 쓰는 곳이 있어 이름만 남긴다). */
export const ISO_ASSETS: string[] = [];

/**
 * 벽지·바닥재 한 장. 도트 무늬(pixelArt)만 1:1 로 깐다.
 * 예전 정사각 무늬(256px)는 깔지 않고 기본 벽·바닥 색으로 둔다 — 새 무늬로 바뀌면 그때 깔린다.
 */
export type Surface = { url: string; pixelArt: boolean } | null;

type GetImage = (url: string) => HTMLImageElement | null;

/**
 * 면 밝기 — 바닥(윗면)이 가장 밝고 두 벽은 같은 밝기다.
 * 왼쪽 벽만 어둡게 하면 같은 벽지가 양쪽에서 다른 색으로 보여 두 벽을 같게 둔다.
 * 가구 도트(scripts/iso-art)는 앞 왼쪽 위에서 오는 빛으로 면마다 다르게 칠한다 — 작은 물건은 면 차이가 커야 형태가 읽힌다.
 */
const FACE_FLOOR = 1;
const FACE_RIGHT_WALL = 0.95;
const FACE_LEFT_WALL = FACE_RIGHT_WALL;
/** 바닥 판 두께(그림 픽셀) — 하보 방처럼 바닥이 판으로 떠 보이게(하보 8) */
const SLAB = 8;
/**
 * 벽 두께(그림 픽셀, 벽 뒤쪽으로 들어가는 깊이). 벽 윗면과 양 끝 옆면이 바닥 판처럼 보이게 한다.
 * 하보와 같은 8. 방 픽셀로 정수(8 / ART = 4)가 되게 잡는다 — 그림을 방에 얹는 자리가 반 픽셀로 어긋나지 않게.
 */
const WALL_T = 8;
const EDGE: [number, number, number] = [74, 74, 79];
const DEFAULT_WALL: [number, number, number] = [243, 236, 230];
const DEFAULT_FLOOR: [number, number, number] = [230, 220, 207];

type Texture = { w: number; h: number; data: Uint8ClampedArray };
const textures = new Map<string, Texture | null>();

/** 무늬 픽셀. 아직 못 받았으면 undefined(다음 프레임에 다시), 못 읽으면(CORS) null. */
function textureOf(s: Surface, get: GetImage): Texture | null | undefined {
  if (!s || !s.pixelArt) return null;
  const key = s.url;
  if (textures.has(key)) return textures.get(key)!;
  const img = get(s.url);
  if (!img || !img.naturalWidth) return undefined;
  let tex: Texture | null = null;
  try {
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const cx = c.getContext('2d')!;
    cx.drawImage(img, 0, 0, w, h);
    tex = { w, h, data: cx.getImageData(0, 0, w, h).data };
  } catch {
    tex = null;
  }
  textures.set(key, tex);
  return tex;
}

const mod = (a: number, n: number) => ((a % n) + n) % n;

/** 무늬의 평균색 — 벽 윗면·옆면처럼 좁은 면을 한 색으로 칠할 때 쓴다. 무늬가 없으면 fallback. */
function meanColor(t: Texture | null, fallback: [number, number, number]): [number, number, number] {
  if (!t) return fallback;
  let r = 0;
  let g = 0;
  let b = 0;
  const n = t.w * t.h;
  for (let i = 0; i < n; i++) {
    r += t.data[i * 4];
    g += t.data[i * 4 + 1];
    b += t.data[i * 4 + 2];
  }
  return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
}

/**
 * 방 바탕(벽 두 면·바닥·바닥 판)을 방 픽셀 1:1 로 칠한 그림. 벽지·바닥재 조합마다 한 번만 만든다.
 *
 * 하보처럼 평면 무늬를 2:1 로 기울여 깔되, 화면 픽셀마다 무늬 픽셀 하나를 정수 좌표로 집어 온다.
 * 캔버스 변환으로 기울이면 무늬가 소수 배율로 보간돼 픽셀이 반쪽씩 뭉개진다.
 *   벽: u = 모서리에서 떨어진 가로 픽셀, v = 벽 윗변에서 내려온 픽셀 — 가로줄은 2:1 계단, 세로줄은 그대로 세로
 *   바닥: u·v = 오른쪽·왼쪽 벽 방향 거리(한 칸 = 32)
 * 좌표와 무늬는 모두 그림 픽셀(ART 배) 단위다.
 */
const planes = new Map<string, HTMLCanvasElement>();
/** 아래 값은 모두 그림 픽셀(ART 배) — 칸 64×32, 벽 높이 256 */
const N_W = ISO_N * ISO_HW * ART;
const N_H = ISO_N * ISO_HH * ART;
const ART_WALL_H = WALL_H * ART;
/** 벽 두께만큼 왼쪽·오른쪽·위에 여백을 둔다(벽 윗면·옆면이 방 밖으로 나온다) */
const PLANE_W = N_W * 2 + WALL_T * 2;
const PLANE_H = WALL_T + ART_WALL_H + N_H * 2 + SLAB + 1;

function roomPlanes(wall: Texture | null, floor: Texture | null, key: string, walls: boolean) {
  const hit = planes.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = PLANE_W;
  c.height = PLANE_H;
  const cx = c.getContext('2d')!;
  const img = cx.createImageData(PLANE_W, PLANE_H);
  const out = img.data;
  const sample = (t: Texture | null, u: number, v: number, fallback: [number, number, number]) => {
    if (!t) return fallback;
    const i = (mod(v, t.h) * t.w + mod(u, t.w)) * 4;
    return [t.data[i], t.data[i + 1], t.data[i + 2]] as [number, number, number];
  };
  // 벽 윗면·옆면은 무늬 대신 벽지 평균색으로 칠한다 — 좁은 면에 무늬가 잘려 들어가면 지저분하다
  const wallTone = meanColor(wall, DEFAULT_WALL);
  // 0 빈칸 · 1 왼쪽 벽 · 2 오른쪽 벽 · 3 바닥 · 4 바닥 판 · 5 벽 윗면 · 6 왼쪽 벽 옆면 · 7 오른쪽 벽 옆면
  const kind = new Uint8Array(PLANE_W * PLANE_H);
  const put = (px: number, py: number, k: number, rgb: [number, number, number], f: number) => {
    // 벽 없이(바닥과 바닥 판만) 그리는 방 — 지금 보는 방 앞쪽에 붙은 방은 벽이 그 방을 가린다
    if (!walls && k !== 3 && k !== 4) return;
    const i = py * PLANE_W + px;
    kind[i] = k;
    out[i * 4] = Math.min(255, Math.round(rgb[0] * f));
    out[i * 4 + 1] = Math.min(255, Math.round(rgb[1] * f));
    out[i * 4 + 2] = Math.min(255, Math.round(rgb[2] * f));
    out[i * 4 + 3] = 255;
  };
  const inT = (v: number) => v >= 0 && v <= WALL_T;
  for (let py = 0; py < PLANE_H; py++) {
    for (let px = 0; px < PLANE_W; px++) {
      // 픽셀 가운데, 방 모서리(뒤 꼭짓점) 기준
      const X = px - WALL_T - N_W + 0.5;
      const Y = py - WALL_T - ART_WALL_H + 0.5;
      const ax = Math.abs(X);
      const back = ax / 2;
      if (Y >= back && ax < N_W) {
        if (ax / N_W + Math.abs(Y - N_H) / N_H <= 1) {
          const u = Math.floor((X + 2 * Y) / 2);
          const v = Math.floor((2 * Y - X) / 2);
          put(px, py, 3, sample(floor, u, v, DEFAULT_FLOOR), FACE_FLOOR);
          continue;
        }
        // 바닥 앞 두 변 아래 판 — 바닥 무늬를 이어 받아 어둡게
        const edge = 2 * N_H - back;
        if (Y > edge && Y <= edge + SLAB) {
          const ex = X;
          const ey = edge - 0.5;
          const u = Math.floor((ex + 2 * ey) / 2);
          const v = Math.floor((2 * ey - ex) / 2);
          put(px, py, 4, sample(floor, u, v, DEFAULT_FLOOR), X < 0 ? 0.8 : 0.66);
        }
        continue;
      }
      if (ax < N_W && Y >= back - ART_WALL_H && Y < back) {
        const u = Math.floor(ax);
        const v = Math.floor(Y - (back - ART_WALL_H));
        if (X < 0) put(px, py, 1, sample(wall, u, v, DEFAULT_WALL), FACE_LEFT_WALL);
        else put(px, py, 2, sample(wall, u, v, DEFAULT_WALL), FACE_RIGHT_WALL);
        continue;
      }
      // 벽 윗면 — 벽 윗변을 벽 뒤쪽(왼쪽 벽은 왼쪽 위, 오른쪽 벽은 오른쪽 위)으로 두께만큼 민 띠, 모서리에서 만나는 작은 마름모
      // z: 벽 윗변 높이에서 위로 올라간 정도(×2). 왼쪽 띠는 윗변 점 a 에서 (−1, −½)·s, 오른쪽 띠는 (1, −½)·t 만큼 민 점이다.
      const z = -2 * (Y + ART_WALL_H);
      const sL = (z - X) / 2;
      const sR = (z + X) / 2;
      const capL = (X + z) / 2 >= -N_W && (X + z) / 2 <= 0 && inT(sL);
      const capR = (X - z) / 2 >= 0 && (X - z) / 2 <= N_W && inT(sR);
      const corner = inT(sL) && inT(sR);
      if (capL || capR || corner) {
        put(px, py, 5, wallTone, 1.02);
        continue;
      }
      // 벽 양 끝 옆면 — 바깥 세로변을 벽 뒤쪽으로 두께만큼 민 면. 바닥 판 아래 끝까지 내려 판과 이어 보이게 한다.
      const t = ax - N_W;
      if (t > 0 && t <= WALL_T) {
        const y = Y + t / 2;
        if (y >= N_H - ART_WALL_H && y <= N_H + SLAB) put(px, py, X < 0 ? 6 : 7, wallTone, X < 0 ? 0.8 : 0.66);
      }
    }
  }
  // 테두리 — 방 바깥 윤곽은 진하게, 벽 면과 윗면·옆면이 만나는 선과 두 벽이 만나는 모서리는 옅게
  const at = (px: number, py: number) => (px < 0 || py < 0 || px >= PLANE_W || py >= PLANE_H ? 0 : kind[py * PLANE_W + px]);
  const ink = (px: number, py: number, rgb: [number, number, number]) => {
    const i = (py * PLANE_W + px) * 4;
    out[i] = rgb[0];
    out[i + 1] = rgb[1];
    out[i + 2] = rgb[2];
  };
  const shade = (px: number, py: number, f: number) => {
    const i = (py * PLANE_W + px) * 4;
    ink(px, py, [out[i] * f, out[i + 1] * f, out[i + 2] * f].map(Math.round) as [number, number, number]);
  };
  for (let py = 0; py < PLANE_H; py++) {
    for (let px = 0; px < PLANE_W; px++) {
      const k = at(px, py);
      if (!k || k === 3) continue;
      if (!at(px, py - 1) || !at(px, py + 1) || !at(px - 1, py) || !at(px + 1, py)) {
        ink(px, py, EDGE);
        continue;
      }
      const wallPx = k === 1 || k === 2;
      if (wallPx && px === WALL_T + N_W) shade(px, py, 0.86);
      // 벽 면 위 끝(윗면과 만나는 곳)·바깥 끝(옆면과 만나는 곳)
      else if (wallPx && (at(px, py - 1) === 5 || at(px - 1, py) === 6 || at(px + 1, py) === 7)) shade(px, py, 0.78);
    }
  }
  cx.putImageData(img, 0, 0);
  planes.set(key, c);
  // 벽지·바닥을 이것저것 눌러 볼 때 쌓이지 않게 최근 몇 장만 둔다
  if (planes.size > 12) planes.delete(planes.keys().next().value!);
  return c;
}

/**
 * 방 바탕 — 벽 두 면·바닥 마름모·바닥 판. 고른 벽지·바닥재 무늬를 1:1 로 깔고, 면마다 밝기를 달리한다.
 * 무늬 그림을 아직 못 받았으면 기본 색으로 칠해 두었다가 받으면 다시 만든다.
 */
export function drawIsoRoom(
  ctx: CanvasRenderingContext2D,
  r: IsoRoom,
  get: GetImage,
  wallpaper: Surface,
  flooring: Surface,
  walls = true,
) {
  const wall = textureOf(wallpaper, get);
  const floor = textureOf(flooring, get);
  const key = `${wall ? wallpaper!.url : '-'}#${floor ? flooring!.url : '-'}#${walls ? 'w' : 'f'}`;
  const c = roomPlanes(wall ?? null, floor ?? null, key, walls);
  // 벽 두께만큼 둔 여백을 빼고 방 자리에 맞춘다
  ctx.drawImage(c, r.left.x - WALL_T / ART, r.back.y - WALL_H - WALL_T / ART, PLANE_W / ART, PLANE_H / ART);
}
