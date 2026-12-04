#!/usr/bin/env node
/**
 * 쿼터뷰 도트 그림(하보 방식)을 코드로 찍어 PNG 로 낸다 — 벽지·바닥재 무늬, 아기 침대, 창문.
 *
 *   node scripts/iso-art/build.mjs        → ~/Downloads/베이비룸 도트 그림/*.png 와 각 그림의 발자국·기준점(meta.json)
 *
 * 하보 기본 배율과 같은 해상도로 그린다 — 바닥 한 칸이 그림 64×32 픽셀(방 좌표 32×16 의 ART=2 배).
 * 앱은 늘리거나 기울이지 않고 방 그림 격자에 맞춰 그대로 찍는다(RoomItem.pixelArt, isoRoom.ts 의 ART).
 * 가구는 상자(직육면체)를 쌓아 만들고 2:1 로 투영한다. 그래서 각도·빛 방향이 방과 어긋날 수 없다.
 *
 * 좌표(월드): x 는 오른쪽 벽을 따라(화면 오른쪽 아래), y 는 왼쪽 벽을 따라(화면 왼쪽 아래), z 는 위.
 * 바닥 한 칸은 16×16 단위이고, 한 단위는 그림 픽셀 SCALE(2)개다 — 화면에서 한 칸이 가로 64 × 세로 32 가 된다.
 * 단위를 키워 찍으므로 사선이 더 매끄럽고, 윤곽선은 그대로 1픽셀이라 하보처럼 가늘다.
 *   화면 x = x − y,  화면 y = (x + y) / 2 − z
 * 빛은 앞 왼쪽 위에서 온다 — 윗면이 가장 밝고, 왼쪽을 보는 면(+y), 오른쪽을 보는 면(+x) 순으로 어둡다.
 * 방의 벽도 같은 규칙으로 칠한다(오른쪽 벽 = +y 면, 왼쪽 벽 = +x 면). 값은 isoRoom.ts 의 FACE_* 와 같아야 한다.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

/**
 * 그림은 다운로드 폴더의 '베이비룸 도트 그림' 에 모은다(찾기 쉽게). 앱 로컬 개발은 app/public/room/iso 가
 * 이 폴더를 가리키는 링크라 /room/iso/*.png 로 그대로 보인다. 다른 곳에 내려면 ISO_ART_OUT 을 준다.
 */
const OUT = process.env.ISO_ART_OUT ?? join(homedir(), 'Downloads', '베이비룸 도트 그림');

/** 방 좌표 1픽셀에 그림 픽셀 몇 개인가 — isoRoom.ts 의 ART 와 같아야 한다 */
const ART = 2;
/** 바닥 한 칸(월드 단위) */
const CELL = 16;
/** 월드 한 단위의 그림 픽셀 수 — 하보 기본 배율(칸 64×32) */
const SCALE = 2;
/** 면 밝기 — 빛은 앞 왼쪽 위에서 */
const FACE = { top: 1, y: 0.9, x: 0.76 };
/** 바깥 윤곽선 */
const OUTLINE = [92, 70, 58];

/* ------------------------------------------------------------------ PNG */

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
/** RGBA 바이트(w×h×4) → PNG */
function png(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
const shade = (c, k) => c.map((v) => Math.max(0, Math.min(255, Math.round(v * k))));

/* ------------------------------------------------------------------ 상자 투영 */

/**
 * 상자 목록을 2:1 로 투영해 찍는다. 픽셀마다 세 면(윗면·+y 면·+x 면)을 풀어 가장 앞(x+y+z 가 큰) 것을 쓴다.
 * anchor 는 월드 좌표 한 점 — 그 점이 놓이는 그림 픽셀을 기준점으로 돌려준다.
 * 그림 크기는 16 의 배수로 맞춘다(앱의 칸 좌표가 16px 단위다).
 */
function renderBoxes(boxes0, anchor0, { outline = OUTLINE, size = 0 } = {}) {
  const k = (v) => v * SCALE;
  const boxes = boxes0.map((b) => ({ ...b, x0: k(b.x0), x1: k(b.x1), y0: k(b.y0), y1: k(b.y1), z0: k(b.z0), z1: k(b.z1) }));
  const anchor = { x: k(anchor0.x), y: k(anchor0.y), z: k(anchor0.z) };
  const proj = (x, y, z) => [x - y, (x + y) / 2 - z];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const b of boxes) {
    for (const x of [b.x0, b.x1]) for (const y of [b.y0, b.y1]) for (const z of [b.z0, b.z1]) {
      const [sx, sy] = proj(x, y, z);
      minX = Math.min(minX, sx); maxX = Math.max(maxX, sx);
      minY = Math.min(minY, sy); maxY = Math.max(maxY, sy);
    }
  }
  // 윤곽선 자리 1px 씩
  const bw = Math.ceil(maxX - minX) + 2;
  const bh = Math.ceil(maxY - minY) + 2;
  // size 를 주면 그 크기 정사각형에 그린다(어드민이 가구 그림을 192×192 로만 받는다)
  const W = size || Math.ceil(bw / 16) * 16;
  const H = size || Math.ceil(bh / 16) * 16;
  // 그림을 가로 가운데·아래에 붙인다
  const ox = Math.floor((W - bw) / 2) + 1 - Math.floor(minX);
  const oy = H - bh + 1 - Math.floor(minY);

  const rgba = new Uint8ClampedArray(W * H * 4);
  const depth = new Float32Array(W * H).fill(-Infinity);
  const owner = new Int16Array(W * H).fill(-1);
  const E = 1e-6;
  boxes.forEach((b, bi) => {
    for (let py = 0; py < H; py++) {
      for (let px = 0; px < W; px++) {
        const sx = px + 0.5 - ox;
        const sy = py + 0.5 - oy;
        const hits = [];
        // 윗면 z = z1
        {
          const z = b.z1;
          const s = 2 * (sy + z);
          const x = (s + sx) / 2;
          const y = (s - sx) / 2;
          if (x >= b.x0 - E && x <= b.x1 + E && y >= b.y0 - E && y <= b.y1 + E) hits.push([x + y + z, b.top ?? b.color, FACE.top, true]);
        }
        // +y 면 y = y1 (화면 왼쪽 아래를 본다)
        {
          const y = b.y1;
          const x = sx + y;
          const z = (x + y) / 2 - sy;
          if (x >= b.x0 - E && x <= b.x1 + E && z >= b.z0 - E && z <= b.z1 + E) hits.push([x + y + z, b.sideY ?? b.color, FACE.y]);
        }
        // +x 면 x = x1 (화면 오른쪽 아래를 본다)
        {
          const x = b.x1;
          const y = x - sx;
          const z = (x + y) / 2 - sy;
          if (y >= b.y0 - E && y <= b.y1 + E && z >= b.z0 - E && z <= b.z1 + E) hits.push([x + y + z, b.sideX ?? b.color, FACE.x]);
        }
        for (const [d, color, k, isTop] of hits) {
          // 비치는 망사(see) — 옆면을 바둑판으로 한 칸 건너 비워 안쪽(매트리스·건너편 벽)이 보이게
          if (b.see && !isTop && (px + py) % 2 === 1) continue;
          const i = py * W + px;
          if (d <= depth[i]) continue;
          depth[i] = d;
          owner[i] = bi;
          // 망사(mesh) — 한 칸 건너 살짝 어둡게 찍어 촘촘한 그물 느낌. alt 가 있으면 그 색과 바둑판으로 번갈아 찍는다.
          const odd = (px + py) % 2 === 1;
          const c = b.alt && odd ? hex(b.alt) : shade(hex(color), (b.flat ? 1 : k) * (b.mesh && odd ? 0.95 : 1));
          rgba.set([...c, 255], i * 4);
        }
      }
    }
  });

  // 상자끼리 맞닿는 선 — 뒤에 있는 상자와 만나는 앞 상자 가장자리를 살짝 어둡게(하보 가구의 안쪽 선)
  const inner = new Uint8Array(W * H);
  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      const i = py * W + px;
      if (owner[i] < 0) continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = px + dx, ny = py + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const j = ny * W + nx;
        if (owner[j] >= 0 && owner[j] !== owner[i] && depth[j] < depth[i] - 1.5 && !boxes[owner[i]].noLine &&
          // 한 덩어리(group)를 잘게 쌓은 조각끼리는 선을 긋지 않는다(둥근 테두리)
          (boxes[owner[i]].group === undefined || boxes[owner[i]].group !== boxes[owner[j]].group)) inner[i] = 1;
      }
    }
  }
  for (let i = 0; i < W * H; i++) {
    if (!inner[i]) continue;
    rgba.set(shade([rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]], 0.88), i * 4);
  }
  // 바깥 윤곽선 — 칠해진 픽셀 바로 바깥 한 줄. 난간 살 사이 같은 안쪽 틈은 비워 둔다(뒤 벽이 비쳐야 한다).
  const filled = (x, y) => x >= 0 && y >= 0 && x < W && y < H && rgba[(y * W + x) * 4 + 3] === 255;
  const outside = new Uint8Array(W * H);
  const stack = [];
  for (let px = 0; px < W; px++) stack.push(px, (H - 1) * W + px);
  for (let py = 0; py < H; py++) stack.push(py * W, py * W + W - 1);
  while (stack.length) {
    const i = stack.pop();
    if (outside[i] || rgba[i * 4 + 3] === 255) continue;
    outside[i] = 1;
    const x = i % W;
    const y = (i - x) / W;
    if (x > 0) stack.push(i - 1);
    if (x < W - 1) stack.push(i + 1);
    if (y > 0) stack.push(i - W);
    if (y < H - 1) stack.push(i + W);
  }
  const edge = [];
  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      if (filled(px, py) || !outside[py * W + px]) continue;
      if (filled(px + 1, py) || filled(px - 1, py) || filled(px, py + 1) || filled(px, py - 1)) edge.push(py * W + px);
    }
  }
  for (const i of edge) rgba.set([...outline, 255], i * 4);

  const [ax, ay] = proj(anchor.x, anchor.y, anchor.z);
  return { W, H, rgba, anchorX: Math.round(ax + ox), anchorY: Math.round(ay + oy) };
}

/* ------------------------------------------------------------------ 무늬 */

/** 무늬 한 장. fn(u, v) → '#rrggbb' */
function texture(W, H, fn) {
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let v = 0; v < H; v++) for (let u = 0; u < W; u++) rgba.set([...hex(fn(u, v)), 255], (v * W + u) * 4);
  return { W, H, rgba };
}

/**
 * 무늬를 SCALE 배로 키운다(이웃 픽셀 그대로). 무늬는 한 칸 16 단위로 설계했고, 방은 한 칸에 무늬 픽셀 32개를 깐다.
 * 그래서 칸에 대한 무늬 크기는 예전과 같다.
 */
function upscale(t) {
  const W = t.W * SCALE, H = t.H * SCALE;
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (Math.floor(y / SCALE) * t.W + Math.floor(x / SCALE)) * 4;
    rgba.set(t.rgba.subarray(i, i + 4), (y * W + x) * 4);
  }
  return { W, H, rgba };
}

/**
 * 벽지 — 크림빛 분홍 바탕에 가는 세로 줄무늬, 줄 사이에 작은 하트(엇갈려 두 줄).
 * 벽 무늬는 u(벽을 따라 1px)·v(위에서 아래 1px)로 깔린다. 세로선은 쿼터뷰에서도 세로라 계단이 생기지 않는다.
 */
const HEART = ['.##.##.', '#######', '#######', '.#####.', '..###..', '...#...'];
const wallpaper = texture(32, 48, (u, v) => {
  if (u === 0 || u === 1) return '#EFCAD4';
  if (u === 2) return '#F6DDE4';
  for (const [hx0, hy0] of [[13, 8], [13 + 16, 32]]) {
    const hx = (u - hx0 + 32) % 32;
    const hy = v - hy0;
    if (hx >= 0 && hx < 7 && hy >= 0 && hy < 6) {
      if (HEART[hy][hx] !== '#') break;
      // 왼쪽 위 한 점은 밝게(하트에 빛)
      return hy === 1 && hx === 1 ? '#FBD3DD' : '#F3AFC0';
    }
  }
  return (u + v) % 16 === 0 ? '#F8E6EA' : '#FBEDF0';
});

/**
 * 별 줄무늬 벽지 — AI 로 뽑은 시안(하늘색 띠 + 금색 반짝이)을 도트 격자에 맞춰 다시 찍은 것.
 * 시안은 도트 크기가 일정하지 않아 그대로 줄이면 선이 끊기고 별이 뭉개진다. 그래서 무늬 구조만 읽어 왔다.
 *   한 벌 20칸: 진한 선 1 · 흰 선 1 · 하늘색 띠 7 · 흰 선 1 · 진한 선 1 · 크림 9 — 가로 5벌(100)이 이음매 없이 반복된다.
 *   반짝이 위치는 시안 그대로(세로 150 — 벽 높이(그림 256)보다 커서 세로로는 이어 붙이지 않는다).
 */
const STRIPE = ['C', 'C', 'C', 'D', 'W', 'B', 'B', 'B', 'B', 'B', 'B', 'B', 'W', 'D', 'C', 'C', 'C', 'C', 'C', 'C'];
const STRIPE_COLOR = { C: '#FDF9F2', D: '#91B2DC', W: '#F6FAFE', B: '#C9DEFC' };
/** 네 갈래 반짝이 — o 바깥(진한 금) · g 금 · l 가운데 빛 · . 비움 */
const SPARKLE = ['...o...', '...g...', '..ogo..', 'oggLggo', '..ogo..', '...g...', '...o...'];
const SPARKLE_COLOR = { o: '#D49A09', g: '#E6AE1A', L: '#FFE48A' };
const STARS = [[28, 2], [60, 4], [79, 11], [12, 13], [51, 20], [93, 26], [2, 30], [32, 31], [72, 34], [48, 49], [14, 50], [87, 58], [68, 59], [28, 65], [48, 74], [10, 81], [78, 83], [32, 89], [92, 95], [53, 99], [4, 104], [72, 104], [21, 111], [86, 117], [42, 124], [9, 128], [70, 136], [92, 142], [27, 146]];
const wallpaperStar = (() => {
  const W = 100, H = 150;
  const t = texture(W, H, (u) => STRIPE_COLOR[STRIPE[u % 20]]);
  const put = (u, v, hexColor) => t.rgba.set([...hex(hexColor), 255], ((((v % H) + H) % H) * W + (((u % W) + W) % W)) * 4);
  for (const [cx, cy] of STARS) {
    SPARKLE.forEach((row, dy) => [...row].forEach((ch, dx) => ch !== '.' && put(cx + dx - 3, cy + dy - 3, SPARKLE_COLOR[ch])));
    // 대각선 작은 반짝임 네 점
    for (const [dx, dy] of [[-2, -2], [2, -2], [-2, 2], [2, 2]]) put(cx + dx, cy + dy, '#EDB82C');
  }
  return t;
})();

/**
 * 바닥재 — 밝은 원목 마루. u 는 오른쪽 벽 방향, v 는 왼쪽 벽 방향(바닥 한 칸 = 16×16).
 * 판 폭 8, 판 이음은 줄마다 엇갈린다. 판마다 결 색을 조금씩 달리한다.
 */
const floorWood = texture(96, 16, (u, v) => {
  const row = Math.floor(v / 8);
  const w = v % 8;
  if (w === 7) return '#B98C62';
  const seam = row % 2 ? 48 : 0;
  const x = (u - seam + 96) % 96;
  if (x === 0) return '#BF9168';
  if (x === 1) return '#F0D3AE';
  const tone = (Math.floor((u - seam + 96) / 48) + row) % 3;
  const base = ['#E7C59D', '#E3BF95', '#EACBA4'][tone];
  // 나뭇결 — 판 안쪽 가로선 조각
  if (w === 3 && (x * 5 + row * 11) % 19 < 6) return '#DDB68B';
  if (w === 0) return '#EFD2AD';
  return base;
});

/* ------------------------------------------------------------------ 아기 침대 */

/**
 * 아기 침대(원목 아기 침대) — 바닥 3×2 칸.
 * 네 기둥(머리 장식), 바닥판·매트리스, 둘레 위·아래 난간과 살, 이불·베개.
 */
function crib() {
  const X = 3 * CELL, Y = 2 * CELL;
  const wood = '#F2E1C8';
  const woodTop = '#FBF2E4';
  const boxes = [];
  const box = (x0, x1, y0, y1, z0, z1, color = wood, top = woodTop, extra = {}) =>
    boxes.push({ x0, x1, y0, y1, z0, z1, color, top, ...extra });
  const post = (x, y) => {
    box(x, x + 3, y, y + 3, 0, 38);
    // 기둥 머리 — 한 단 굵게
    box(x - 0.5, x + 3.5, y - 0.5, y + 3.5, 38, 41);
  };
  post(0, 0);
  post(X - 3, 0);
  post(0, Y - 3);
  post(X - 3, Y - 3);
  // 바닥판 · 매트리스(옆면은 하늘빛 그림자)
  box(1, X - 1, 1, Y - 1, 8, 11);
  box(2, X - 2, 2, Y - 2, 11, 16, '#FFFFFF', '#FFFFFF', { sideX: '#E3EEF2', sideY: '#EBF3F6' });
  // 이불(민트, 접힌 끝단) · 베개
  box(20, X - 4, 3, Y - 3, 16, 18, '#B9E0D2', '#C9E9DD');
  box(20, 23, 3, Y - 3, 16, 19, '#D7F0E7', '#E4F6EF');
  box(5, 14, 7, Y - 7, 16, 21, '#FFFFFF', '#FFFFFF', { sideX: '#EDEFF3', sideY: '#F4F5F8' });
  // 난간 — 아래(살이 꽂히는 대)·위(손잡이)
  const rail = (x0, x1, y0, y1, z0, z1) => box(x0, x1, y0, y1, z0, z1);
  for (const [z0, z1] of [[10, 13], [32, 35]]) {
    rail(3, X - 3, 0.5, 2.5, z0, z1);
    rail(3, X - 3, Y - 2.5, Y - 0.5, z0, z1);
    rail(0.5, 2.5, 3, Y - 3, z0, z1);
    rail(X - 2.5, X - 0.5, 3, Y - 3, z0, z1);
  }
  // 살 — 5칸마다 2칸 굵기
  for (let x = 6; x <= X - 7; x += 5) {
    rail(x, x + 2, 1, 2, 13, 32);
    rail(x, x + 2, Y - 2, Y - 1, 13, 32);
  }
  for (let y = 6; y <= Y - 7; y += 5) {
    rail(1, 2, y, y + 2, 13, 32);
    rail(X - 2, X - 1, y, y + 2, 13, 32);
  }
  // 기준점 = 발자국 앞 꼭짓점
  return { ...renderBoxes(boxes, { x: X, y: Y, z: 0 }), footW: 3, footD: 2 };
}

/* ------------------------------------------------------------------ 신생아 침대 */

/**
 * 신생아 침대(협탁형 베시넷) — 사용자가 준 시안(~/Downloads/신생아 침대.png)과 제품 사진을 2:1 쿼터뷰로 다시 찍은 것. 192×192.
 * 시안의 모양과 색(15색)을 그대로 따른다 — 둥근 패드 테두리, 바둑판 망사, 앞 모서리 기둥과 흰 고리, 아래 천 띠,
 * 왼쪽 끝 둥근 경첩, 흰 C자 다리와 베이지 받침대, 바퀴. 면마다 시안의 밝은 색·기본 색·그늘 색을 그대로 칠한다(flat).
 */
function newbornBed() {
  // 실물 약 90×55cm, 테두리 높이 약 80cm. 원목 아기 침대(3×2칸 ≈ 120×60cm)보다 작게 — 2.5×1.5칸, 테두리 36 단위.
  // 어드민은 윤곽에서 발자국을 3×2 로 읽는다(2.5 를 올림).
  const X = 40, Y = 24;
  // 시안 색 — 밝은 면 · 기본 · 그늘
  const fab = { color: '#E5CFB8', top: '#FAEAD7', sideY: '#E5CFB8', sideX: '#CDB59C', flat: true };
  const fabDark = { color: '#CDB59C', top: '#D5C0AB', sideY: '#CDB59C', sideX: '#B99E85', flat: true };
  const net = { color: '#FCFBFC', top: '#FCFBFC', sideY: '#FCFBFC', sideX: '#EDE8EA', alt: '#EDE8EA', flat: true, noLine: true };
  const tube = { color: '#FCFBFC', top: '#FCFBFC', sideY: '#FCFBFC', sideX: '#D8D1CC', flat: true };
  const wheel = { color: '#705744', top: '#83664F', sideY: '#705744', sideX: '#624E46', flat: true };
  const sheet = { color: '#FFFFFF', top: '#FFFFFF', sideY: '#F4F2F1', sideX: '#E6E1DE', flat: true };
  const quilt = { color: '#F3E6CF', top: '#FBF2E2', sideY: '#F3E6CF', sideX: '#E2D2B6', alt: '#F3E6CF', flat: true };
  const quiltFold = { color: '#FBF2E2', top: '#FFF9EE', sideY: '#FBF2E2', sideX: '#EADCC4', flat: true };
  const boxes = [];
  const box = (x0, x1, y0, y1, z0, z1, style) => boxes.push({ x0, x1, y0, y1, z0, z1, ...style });

  /** 둥근 모서리 사각 고리(바깥 x0~x1·y0~y1, 반지름 r, 두께 t) — 1단위 폭 조각으로 쌓는다 */
  let groups = 0;
  /**
   * 둥근 모서리 사각 고리(바깥 x0~x1·y0~y1, 반지름 r, 두께 t) — 1단위 폭 조각으로 쌓는다.
   * 조각마다 옆면 두 개(+x·+y)가 계단처럼 번갈아 보여 줄무늬가 생기므로, 둥근 곳은 그 자리가 향한 쪽(바깥 법선)의
   * 면 색 하나로 두 옆면을 칠한다 — 앞을 보면 +y 색, 오른쪽을 보면 +x 색.
   */
  const ring = (x0, x1, y0, y1, r, t, z0, z1, style0) => {
    const group = ++groups;
    const inset = (x, a0, a1, rr) => {
      const d = Math.min(x - a0, a1 - x);
      if (rr <= 0 || d >= rr) return 0;
      return rr - Math.sqrt(Math.max(0, rr * rr - (rr - d) ** 2));
    };
    const faceAt = (cx, y) => {
      // 오른쪽 앞 모서리(가장 잘 보이는 곳)의 법선으로 고른다. 왼쪽 끝은 +x 면이 다음 조각에 가려 상관없다.
      const ox = cx - (x1 - r);
      if (ox <= 0) return style0.sideY;
      const oy = y - (y1 - r);
      return ox > Math.max(0, oy) ? style0.sideX : style0.sideY;
    };
    for (let x = x0; x < x1; x += 1) {
      const cx = x + 0.5;
      const o = inset(cx, x0, x1, r);
      const lo = y0 + o, hi = y1 - o;
      const f = faceAt(cx, hi);
      const front = { ...style0, group, sideX: f, sideY: f };
      const back = { ...style0, group };
      if (cx > x0 + t && cx < x1 - t) {
        const ii = inset(cx, x0 + t, x1 - t, r - t);
        box(x, x + 1, lo, y0 + t + ii, z0, z1, back);
        box(x, x + 1, y1 - t - ii, hi, z0, z1, front);
      } else {
        box(x, x + 1, lo, hi, z0, z1, front);
      }
    }
  };

  // 받침 — 양 끝 가로대(바퀴 넷, 발자국 네 꼭짓점) · 가운데 긴 대
  for (const x of [0, X - 2.5]) {
    box(x, x + 2.5, 0.5, Y - 0.5, 2, 3.5, fab);
    for (const y of [0, Y - 2.5]) box(x, x + 2.5, y, y + 2.5, 0, 2, wheel);
  }
  box(2.5, X - 2.5, Y / 2 - 0.75, Y / 2 + 0.75, 2, 3.5, fab);
  // C자 다리(흰 관) — 받침에서 바깥으로 섰다가 안으로 휘어 바구니 밑에 붙는다. 위는 베이지 고리.
  const leg = [[3.5, 7, 0], [7, 10.5, 0.75], [10.5, 14, 1.5], [14, 16, 2]];
  for (const side of [0, 1]) {
    for (const [z0, z1, dx] of leg) {
      const x = side ? X - 2.5 - dx : 0.5 + dx;
      box(x, x + 2, Y / 2 - 1, Y / 2 + 1, z0, z1, tube);
    }
    const cx = side ? X - 5.5 : 2;
    box(cx, cx + 3.5, Y / 2 - 1.5, Y / 2 + 1.5, 16, 17.5, fabDark);
  }
  // 왼쪽 끝 둥근 경첩
  box(-0.5, 2.5, Y / 2 - 2.5, Y / 2 + 2.5, 16, 20, fab);

  // 바구니 — 바닥 · 아래 천 띠 · 비치는 망사 벽 · 패드 테두리
  ring(1, X - 1, 1, Y - 1, 5, 5, 17.5, 19, fabDark);
  ring(1, X - 1, 1, Y - 1, 5, 1.5, 19, 23.5, fab);
  ring(1, X - 1, 1, Y - 1, 5, 1.5, 23.5, 33, { ...net, see: true });
  ring(0, X, 0, Y, 6, 3, 33, 36, fab);
  // 안 — 흰 매트리스, 발치 쪽 크림 와플 이불(접힌 단), 머리맡 베개
  ring(2.5, X - 2.5, 2.5, Y - 2.5, 3.5, 20, 19, 21, sheet);
  box(17, X - 4, 4, Y - 4, 21, 22, quilt);
  box(17, 18.5, 4, Y - 4, 21, 22.75, quiltFold);
  box(5, 11, 7, Y - 7, 21, 23, sheet);
  // 앞 모서리 기둥 두 개(긴 면 양 끝) — 위에 흰 고리
  // 망사보다 한 단위 앞으로 내밀어야 기둥이 또렷하다. 고리는 테두리 앞에 걸쳐 내려온다.
  for (const x of [5, X - 8]) {
    box(x, x + 3, Y - 2, Y, 19, 33, fab);
    box(x + 0.75, x + 2.25, Y - 0.5, Y + 0.5, 30, 35.5, tube);
  }
  // 기준점 = 발자국 앞 꼭짓점. 어드민 규칙대로 192×192 에 그린다.
  return { ...renderBoxes(boxes, { x: X, y: Y, z: 0 }, { outline: hex('#83664F'), size: 192 }), footW: 3, footD: 2 };
}

/* ------------------------------------------------------------------ 화풍 키트 가구 */

/**
 * 공용 팔레트(화풍 고정 프롬프트와 같은 색)로 칠하는 가구들. 면마다 정해진 밝은 색·기본 색·그늘 색을 그대로 쓴다(flat).
 *   top 윗면 · sideY 왼쪽 아래를 보는 면 · sideX 오른쪽 아래를 보는 면
 */
const KIT = {
  white: { top: '#FCFBFC', sideY: '#EDE8EA', sideX: '#D8D1CC' },
  wood: { top: '#FAEAD7', sideY: '#E5CFB8', sideX: '#CDB59C' },
  mint: { top: '#E4F6EF', sideY: '#C9E9DD', sideX: '#A8DAC6' },
  butter: { top: '#FFF1C2', sideY: '#F7E3A1', sideX: '#E2C06E' },
  pink: { top: '#FFE3EA', sideY: '#F4B6C2', sideX: '#DE8EA0' },
  sky: { top: '#DCEFFC', sideY: '#A6D8FA', sideX: '#7FB8E6' },
  lav: { top: '#EDE6FA', sideY: '#CFC2F0', sideX: '#A996D8' },
};
const paint = (c, extra = {}) => ({ color: c.sideY, top: c.top, sideY: c.sideY, sideX: c.sideX, flat: true, ...extra });

/** 상자 목록과 둥근 모서리 판(바닥에 까는 러그·둥근 뚜껑)을 만드는 도구 */
function kit() {
  const boxes = [];
  let groups = 0;
  const box = (x0, x1, y0, y1, z0, z1, style) => boxes.push({ x0, x1, y0, y1, z0, z1, ...style });
  /** 둥근 모서리 판(x0~x1·y0~y1, 반지름 r) — 1단위 폭 조각으로 쌓고, 조각끼리는 선을 긋지 않는다 */
  const slab = (x0, x1, y0, y1, r, z0, z1, style) => {
    const group = ++groups;
    for (let x = x0; x < x1; x += 1) {
      const cx = x + 0.5;
      const d = Math.min(cx - x0, x1 - cx);
      const o = d >= r ? 0 : r - Math.sqrt(Math.max(0, r * r - (r - d) ** 2));
      // 둥근 오른쪽 끝은 +x 면 색, 나머지는 +y 면 색으로 두 옆면을 칠한다(계단 줄무늬 방지)
      const f = cx > x1 - r ? style.sideX : style.sideY;
      box(x, x + 1, y0 + o, y1 - o, z0, z1, { ...style, group, sideX: f, sideY: f });
    }
  };
  /**
   * 둥근 모서리 고리(바깥 x0~x1·y0~y1, 반지름 r, 두께 t) — 범퍼 벽처럼 가운데가 빈 테두리.
   * 곧은 변은 칸 축을 그대로 따라 2:1 이 정확하고, 모서리만 1단위 계단으로 둥글게 깎는다.
   */
  const ring = (x0, x1, y0, y1, r, t, z0, z1, style) => {
    const group = ++groups;
    const inset = (v, a0, a1, rr) => {
      const d = Math.min(v - a0, a1 - v);
      return rr <= 0 || d >= rr ? 0 : rr - Math.sqrt(Math.max(0, rr * rr - (rr - d) ** 2));
    };
    for (let x = x0; x < x1; x += 1) {
      const cx = x + 0.5;
      const o = inset(cx, x0, x1, r);
      const f = cx > x1 - r ? style.sideX : style.sideY;
      const front = { ...style, group, sideX: f, sideY: f };
      const back = { ...style, group };
      if (cx > x0 + t && cx < x1 - t) {
        const ii = inset(cx, x0 + t, x1 - t, Math.max(0, r - t));
        box(x, x + 1, y0 + o, y0 + t + ii, z0, z1, back);
        box(x, x + 1, y1 - t - ii, y1 - o, z0, z1, front);
      } else {
        box(x, x + 1, y0 + o, y1 - o, z0, z1, front);
      }
    }
  };
  return { boxes, box, slab, ring };
}

/**
 * 신생아 범퍼 침대 — 바닥 2×3칸(긴 변이 왼쪽 벽과 나란하다). 바닥에 바로 놓는 낮은 침대로,
 * 도톰한 크림색 범퍼 벽이 사방을 두르고 위에 민트 테두리, 안은 흰 매트리스만(아기는 앱이 그린다).
 * 실제 크기 기준(한 칸 약 50cm, 높이 1단위 약 3cm): 120×70cm 남짓, 범퍼 높이 약 27cm.
 */
function bumperBed() {
  const X = 2 * CELL, Y = 3 * CELL;
  const { boxes, box, ring, slab } = kit();
  const pad = paint(KIT.white);
  // 바닥판 · 매트리스(흰 단면, 윗면은 깨끗한 흰색)
  slab(1, X - 1, 1, Y - 1, 4, 0, 2, pad);
  box(3.5, X - 3.5, 3.5, Y - 3.5, 2, 4, paint({ top: '#FFFFFF', sideY: '#F4F2F1', sideX: '#E6E1DE' }));
  // 범퍼 벽 — 아래 크림 몸통, 가운데 누빔 선(한 단 어두운 줄), 위 민트 테두리
  const seam = paint({ top: '#EDE8EA', sideY: '#E2DCD8', sideX: '#CFC7C1' });
  ring(0, X, 0, Y, 5, 3.5, 0, 5, pad);
  ring(0, X, 0, Y, 5, 3.5, 5, 5.5, seam);
  ring(0, X, 0, Y, 5, 3.5, 5.5, 10, pad);
  ring(0, X, 0, Y, 5, 3.5, 10, 11.5, paint(KIT.mint));
  // 누빔 — 바깥 두 면(+x 긴 면, +y 짧은 면)에 세로 박음질 선. 벽보다 아주 살짝 내밀어 앞에 보이게 한다.
  const stitch = { ...seam, noLine: true };
  for (let y = 8; y <= Y - 8; y += 8) box(X - 0.2, X + 0.05, y, y + 0.5, 1, 9.5, stitch);
  for (let x = 8; x <= X - 8; x += 8) box(x, x + 0.5, Y - 0.2, Y + 0.05, 1, 9.5, stitch);
  return { ...renderBoxes(boxes, { x: X, y: Y, z: 0 }, { outline: hex('#83664F') }), footW: 2, footD: 3 };
}

/** 서랍장 — 바닥 2×1칸. 흰 몸통, 원목 상판·다리, 민트 서랍 세 칸과 버터색 손잡이 */
function dresser() {
  const X = 2 * CELL, Y = CELL;
  const { boxes, box } = kit();
  for (const [x, y] of [[1, 1], [X - 3, 1], [1, Y - 3], [X - 3, Y - 3]]) box(x, x + 2, y, y + 2, 0, 3, paint(KIT.wood));
  box(0.5, X - 0.5, 0.5, Y - 0.5, 3, 33, paint(KIT.white));
  box(0, X, 0, Y, 33, 35, paint(KIT.wood));
  for (const [z0, z1] of [[5, 13], [14.5, 22.5], [24, 31.5]]) {
    box(2, X - 2, Y - 0.5, Y + 0.3, z0, z1, paint(KIT.mint));
    box(X / 2 - 2, X / 2 + 2, Y + 0.3, Y + 1.2, (z0 + z1) / 2 - 1, (z0 + z1) / 2 + 1, paint(KIT.butter));
  }
  // 상판 위 작은 화분
  box(X - 9, X - 4, 4, 9, 35, 40, paint(KIT.pink));
  box(X - 8.5, X - 4.5, 4.5, 8.5, 40, 44, paint({ top: '#C9E9DD', sideY: '#A8DAC6', sideX: '#8CC4AE' }));
  return { ...renderBoxes(boxes, { x: X, y: Y, z: 0 }, { outline: hex('#83664F') }), footW: 2, footD: 1 };
}

/** 장난감 상자 — 바닥 1×1칸. 버터색 상자와 둥근 원목 뚜껑, 앞면 분홍 하트, 뚜껑 위 분홍 공 */
function toyBox() {
  const X = CELL, Y = CELL;
  const { boxes, box, slab } = kit();
  box(1, X - 1, 1, Y - 1, 0, 13, paint(KIT.butter));
  slab(0, X, 0, Y, 3, 13, 16, paint(KIT.wood));
  // 앞면(+y) 하트 — HEART 무늬를 한 칸 = 1단위로 앞면에 찍는다(맨 윗줄이 위)
  HEART.forEach((row, r) =>
    [...row].forEach((ch, c) => {
      if (ch !== '#') return;
      const x = X / 2 - 3.5 + c, z = 11 - r;
      box(x, x + 1, Y - 1, Y - 0.4, z - 1, z, paint(KIT.pink, { noLine: true }));
    }),
  );
  // 뚜껑 위에 놓인 하늘색 공
  box(3, 8, 4, 9, 16, 20, paint(KIT.sky));
  box(3.5, 7.5, 4.5, 8.5, 20, 21, paint(KIT.sky));
  return { ...renderBoxes(boxes, { x: X, y: Y, z: 0 }, { outline: hex('#83664F') }), footW: 1, footD: 1 };
}

/** 둥근 러그 — 바닥 3×2칸. 분홍 바탕에 흰 테두리 띠, 두께 1 */
function rug() {
  const X = 3 * CELL, Y = 2 * CELL;
  const { boxes, slab } = kit();
  slab(0, X, 0, Y, 10, 0, 1, paint(KIT.pink));
  slab(3, X - 3, 3, Y - 3, 8, 1, 1.01, paint({ top: '#FFFFFF', sideY: '#FFFFFF', sideX: '#FFFFFF' }, { noLine: true }));
  slab(5, X - 5, 5, Y - 5, 6, 1.01, 1.02, paint(KIT.pink, { noLine: true }));
  return { ...renderBoxes(boxes, { x: X, y: Y, z: 0 }, { outline: hex('#8A4258') }), footW: 3, footD: 2 };
}

/* ------------------------------------------------------------------ 창문 */

/**
 * 네 칸 창문 — 왼쪽 벽(x = 0 평면)에 건다. 오른쪽 벽에 걸면 앱이 좌우를 뒤집는다.
 * 벽을 따라 32(2칸), 높이 34 — 벽 높이(128 단위)의 4분의 1 남짓. 창턱에 작은 화분. 하늘 칸은 앱이 시간대·날씨대로 다시 칠한다
 * (windowSky.ts 가 푸른 픽셀을 하늘로 본다).
 */
function windowLeft() {
  const L = 2 * CELL, Hh = 34;
  const frame = '#F8EFE3';
  const glass = '#A6D8FA';
  const boxes = [
    // 유리(벽에 붙은 판) — 윤곽 안쪽 선이 생기지 않게
    { x0: 0, x1: 0.5, y0: 3, y1: L - 3, z0: 3, z1: Hh - 3, color: glass, flat: true, noLine: true },
    // 틀 네 변
    { x0: 0, x1: 3, y0: 0, y1: L, z0: Hh - 3, z1: Hh, color: frame },
    { x0: 0, x1: 3, y0: 0, y1: L, z0: 0, z1: 3, color: frame },
    { x0: 0, x1: 3, y0: 0, y1: 3, z0: 3, z1: Hh - 3, color: frame },
    { x0: 0, x1: 3, y0: L - 3, y1: L, z0: 3, z1: Hh - 3, color: frame },
    // 가운데 십자 창살
    { x0: 0, x1: 2, y0: L / 2 - 1, y1: L / 2 + 1, z0: 3, z1: Hh - 3, color: frame },
    { x0: 0, x1: 2, y0: 3, y1: L - 3, z0: Hh / 2 - 1, z1: Hh / 2 + 1, color: frame },
    // 창턱
    { x0: 0, x1: 7, y0: -2, y1: L + 2, z0: -3, z1: 0, color: '#E9D3B6', top: '#F6E8D4' },
    // 화분(테라코타)과 잎
    { x0: 1, x1: 6, y0: L - 12, y1: L - 7, z0: 0, z1: 5, color: '#D98E6A', top: '#B9714F' },
    { x0: 1.5, x1: 5.5, y0: L - 11.5, y1: L - 7.5, z0: 5, z1: 9, color: '#8CC77A', top: '#A8DA93' },
    { x0: 2.5, x1: 4.5, y0: L - 10.5, y1: L - 8.5, z0: 9, z1: 12, color: '#7DBB6B', top: '#9AD285' },
  ];
  // 기준점 = 창턱 아랫변 가운데(벽에 닿는 선)
  return renderBoxes(boxes, { x: 0, y: L / 2, z: -3 });
}

/* ------------------------------------------------------------------ 쓰기 */

mkdirSync(OUT, { recursive: true });
const meta = {};
const write = (name, img, extra = {}) => {
  writeFileSync(join(OUT, `${name}.png`), png(img.W, img.H, img.rgba));
  meta[name] = { width: img.W, height: img.H, ...extra };
};
write('wallpaper-stripe-heart', upscale(wallpaper));
write('wallpaper-blue-star', upscale(wallpaperStar));
write('floor-wood', upscale(floorWood));
const c = crib();
// 어드민 칸 수 — 그림이 방 좌표에서 차지하는 틀(그림 픽셀 ÷ ART ÷ 16, 올림)
const tiles = (img) => ({ tileW: Math.ceil(img.W / ART / 16), tileH: Math.ceil(img.H / ART / 16) });
write('crib', c, { footW: c.footW, footD: c.footD, anchorX: c.anchorX, anchorY: c.anchorY, ...tiles(c) });
const nb = newbornBed();
write('신생아 침대', nb, { footW: nb.footW, footD: nb.footD, anchorX: nb.anchorX, anchorY: nb.anchorY, ...tiles(nb) });
for (const [name, make] of [['서랍장', dresser], ['장난감 상자', toyBox], ['러그', rug], ['신생아 범퍼 침대', bumperBed]]) {
  const it = make();
  write(name, it, { footW: it.footW, footD: it.footD, anchorX: it.anchorX, anchorY: it.anchorY, ...tiles(it) });
}
const w = windowLeft();
write('window', w, { anchorX: w.anchorX, anchorY: w.anchorY, ...tiles(w) });
writeFileSync(join(OUT, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`);
console.log(meta);
