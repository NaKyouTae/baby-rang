/**
 * 어드민 아이템 미리보기용 쿼터뷰 방 — 앱 홈(app/.../isoRoom.ts)과 같은 규칙으로 그린다.
 * 앱 규칙(칸 크기·벽 높이·면 밝기·벽 두께·도트 배율)이 바뀌면 여기도 같이 맞춰야 한다.
 */

/** 방 좌표 1픽셀에 그림 픽셀 몇 개 — 앱 isoRoom.ts 의 ART 와 같다 */
export const ART = 2;
/** 바닥 한 칸의 그림 픽셀 가로 절반(64 ÷ 2) — 발자국 꼭짓점 사이 가로 거리 = 칸 수 × 32 */
export const CELL_HALF = 32;

/**
 * 도트 그림에서 앱이 쓸 값을 읽는다 — 관리자가 따로 입력하지 않게.
 *   칸 수(tileW·tileH): 그림 크기 ÷ ART ÷ 16, 올림
 *   바닥 가구: 기준점 = 그림 맨 아래 점(발자국 앞 꼭짓점), 발자국 = 앞 꼭짓점에서 그림 왼쪽·오른쪽 끝까지 거리 ÷ 32
 *   벽 아이템: 기준점 = 벽에 닿는 아랫변(왼쪽 끝 맨 아래 점에서 2:1 로 올라가는 선)의 가로 가운데
 * 그림이 규칙(2:1 쿼터뷰, 밑면이 발자국 마름모)대로 그려져 있다고 본다. 못 읽으면 null.
 */
export async function analyzeSprite(src: string, surface: string) {
  const img = await new Promise<HTMLImageElement | null>((resolve) => {
    const el = new Image();
    el.crossOrigin = "anonymous";
    el.onload = () => resolve(el);
    el.onerror = () => resolve(null);
    el.src = src;
  });
  if (!img) return null;
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  let data: Uint8ClampedArray;
  try {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    data = ctx.getImageData(0, 0, w, h).data;
  } catch {
    return null;
  }
  const solid = (x: number, y: number) => data[(y * w + x) * 4 + 3] >= 128;
  let left = w;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!solid(x, y)) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  const tiles = { tileW: Math.max(1, Math.ceil(w / ART / 16)), tileH: Math.max(1, Math.ceil(h / ART / 16)) };
  if (right < 0) return { ...tiles, anchorX: null, anchorY: null, footW: null, footD: null };
  if (surface === "WALL") {
    // 왼쪽 벽용 그림 — 벽에 닿는 아랫변은 그림 왼쪽 끝 맨 아래 점에서 오른쪽으로 2:1 로 올라간다.
    // 가운데 열의 맨 아래 점을 쓰면 앞으로 튀어나온 창턱 끝을 잡아 몇 도트 낮아진다.
    let yl = h - 1;
    while (yl > 0 && !solid(left, yl)) yl--;
    const cx = Math.round((left + right) / 2);
    return { ...tiles, anchorX: cx, anchorY: Math.round(yl - (cx - left) / 2), footW: null, footD: null };
  }
  // 맨 아래 줄의 칠해진 칸 가운데 — 다리 끝이 두세 칸 걸쳐도 흔들리지 않게
  const xs: number[] = [];
  for (let x = 0; x < w; x++) if (solid(x, bottom)) xs.push(x);
  const anchorX = Math.round(xs.reduce((t, x) => t + x, 0) / xs.length);
  return {
    ...tiles,
    anchorX,
    anchorY: bottom,
    footW: Math.max(1, Math.round((anchorX - left) / CELL_HALF)),
    footD: Math.max(1, Math.round((right + 1 - anchorX) / CELL_HALF)),
  };
}

/** 바닥 한 변의 칸 수 · 칸의 가로 절반·세로 절반(방 픽셀) · 벽 높이(방 픽셀) — 앱과 같다 */
export const ISO_N = 12;
export const ISO_HW = 16;
export const ISO_HH = 8;
export const WALL_H = 128;

export type Pt = { x: number; y: number };

/** 벽지·바닥재 무늬 픽셀 */
export type Texture = { w: number; h: number; data: Uint8ClampedArray };

/** 무늬 그림을 픽셀로 읽는다. 못 읽으면(CORS) null. */
export function textureFrom(img: HTMLImageElement): Texture | null {
  try {
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const cx = c.getContext("2d")!;
    cx.drawImage(img, 0, 0);
    return { w, h, data: cx.getImageData(0, 0, w, h).data };
  } catch {
    return null;
  }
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

/* 앱 isoRoom.ts 의 방 바탕 그리기를 그대로 옮긴 것 */
const FACE_FLOOR = 1;
const FACE_RIGHT_WALL = 0.95;
const FACE_LEFT_WALL = FACE_RIGHT_WALL;
/** 바닥 판 두께(그림 픽셀) — 하보 방처럼 바닥이 판으로 떠 보이게 */
const SLAB = 8;
/**
 * 벽 두께(그림 픽셀, 벽 뒤쪽으로 들어가는 깊이). 벽 윗면과 양 끝 옆면이 바닥 판처럼 보이게 한다.
 * 방 픽셀로 정수(8 / ART = 4)가 되게 잡는다 — 그림을 방에 얹는 자리가 반 픽셀로 어긋나지 않게.
 */
const WALL_T = 8;
const EDGE: [number, number, number] = [74, 74, 79];
const DEFAULT_WALL: [number, number, number] = [243, 236, 230];
const DEFAULT_FLOOR: [number, number, number] = [230, 220, 207];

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

function roomPlanes(wall: Texture | null, floor: Texture | null, key: string) {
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
  if (planes.size > 6) planes.delete(planes.keys().next().value!);
  return c;
}


/**
 * 미리보기 방의 자리(방 픽셀). 벽 두께만큼 왼쪽·위에 여백을 둔다.
 * back 은 두 벽이 만나는 바닥 모서리, left·right·front 는 바닥 마름모 꼭짓점.
 */
export const PAD = WALL_T / ART;
export const ROOM = (() => {
  const cx = PAD + ISO_N * ISO_HW;
  const by = PAD + WALL_H;
  return {
    cx,
    back: { x: cx, y: by },
    left: { x: cx - ISO_N * ISO_HW, y: by + ISO_N * ISO_HH },
    right: { x: cx + ISO_N * ISO_HW, y: by + ISO_N * ISO_HH },
    front: { x: cx, y: by + ISO_N * ISO_HH * 2 },
  };
})();
/** 미리보기 캔버스 크기(방 픽셀) */
export const ROOM_W = PLANE_W / ART;
export const ROOM_H = PLANE_H / ART;

/** 바닥 격자 점(i: 오른쪽 벽을 따라, j: 왼쪽 벽을 따라) */
export const floorPoint = (i: number, j: number): Pt => ({
  x: ROOM.cx + ISO_HW * (i - j),
  y: ROOM.back.y + ISO_HH * (i + j),
});

/** 방 바탕을 (0, 0)에 방 픽셀 크기로 그린다 */
export function drawPreviewRoom(ctx: CanvasRenderingContext2D, wall: Texture | null, floor: Texture | null, key: string) {
  ctx.drawImage(roomPlanes(wall, floor, key), 0, 0, ROOM_W, ROOM_H);
}
