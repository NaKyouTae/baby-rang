import { paintWindowSky, type WindowSky } from './windowSky';
import type { RoomItem } from './DecorateSheet';

/**
 * 방에 놓인 가구 한 개.
 *
 * 좌표는 픽셀이 아니라 타일이다. 픽셀로 저장하면 타일 크기나 기기가 바뀔 때
 * 저장해 둔 방이 전부 어긋난다.
 */
export type Placement = {
  id: string;
  itemId: string;
  name: string;
  spriteKey: string;
  imageUrl: string | null;
  /** 어드민 분류. 러그·바닥재를 바닥에 깔기 위해 들고 있는다. */
  category: string;
  tileX: number;
  tileY: number;
  /** 아이템 원래 칸 수(어드민 값). 화면에서 차지하는 칸은 배율을 곱한 wOf/hOf 로 구한다. */
  tileW: number;
  tileH: number;
  /**
   * 사용자가 고른 크기 배율(1·2·3). 정수만 둔다 — 1.5배처럼 나누면 픽셀이 고르지 않게 늘어난다.
   * 예전에 저장된 배치에는 없어 선택값이다.
   */
  scale?: number;
  /** 좌우 반전 */
  flipX: boolean;
  /**
   * 쿼터뷰 방이라 두 방향뿐이다 — FRONT 는 왼쪽을 보는 그림(imageUrl), SIDE 는 오른쪽을 보는 그림(sideImageUrl).
   * 오른쪽 그림이 있는 아이템만 돌릴 수 있다. 예전 배치에는 없어 선택값이고, 예전에 뒤(BACK)로 둔 배치는 왼쪽으로 본다.
   */
  facing?: Facing;
  /** 오른쪽을 보는 그림과 칸 수(어드민 값). 칸 수가 없으면 왼쪽 칸 수를 그대로 쓴다. */
  sideImageUrl?: string | null;
  sideTileW?: number | null;
  sideTileH?: number | null;
  /** 예전 뒷모습 그림. 쿼터뷰에서는 쓰지 않는다(서버가 아직 주므로 자리만 남긴다). */
  backImageUrl?: string | null;
  /**
   * 아기가 이 아이템으로 무엇을 할 수 있는지(어드민 RoomItem.affordances).
   * HOLD 붙잡기 · SOFT_FLOOR 푹신한 바닥 · BALL 공 · PUSH_WALKER 보행기 · PLAY 장난감 · SLEEP 침대 · SEAT 의자 · SLIDE 미끄럼틀.
   * 예전에 저장된 배치에는 없을 수 있어 선택값이다 — 없으면 분류로 짐작한다.
   */
  affordances?: string[];
  /**
   * 그림이 실시간 데이터로 바뀌는 자리(어드민 RoomItem.dynamicSlot). WEATHER 면 창문 밖 하늘을
   * 지금 날씨·시간대로 칠한다. 예전에 저장된 배치에는 없어 선택값이다 — 카탈로그를 받으면 채워진다.
   */
  dynamicSlot?: string | null;
  /** 붙는 면(어드민 RoomItem.surface) — WALL 이면 쿼터뷰 벽에 기울여 건다. 예전 배치에는 없어 선택값이다. */
  surface?: string | null;
  /**
   * 쿼터뷰 도트 그림(하보 방식) — 그림 1픽셀 = 방 1픽셀로 그대로 찍는다(늘리거나 기울이지 않는다).
   * footW·footD 는 바닥 가구가 차지하는 쿼터뷰 칸, anchorX·anchorY 는 그림 안의 기준점
   * (바닥 가구는 발자국 앞 꼭짓점, 벽에 거는 것은 벽에 닿는 아랫변 가운데).
   */
  pixelArt?: boolean;
  footW?: number | null;
  footD?: number | null;
  anchorX?: number | null;
  anchorY?: number | null;
};

/** 서버(GET /rooms/:childId)가 주는 배치 한 개. 아이템 정보가 함께 붙어 온다. */
export type ServerPlacement = {
  id: string;
  itemId: string;
  tileX: number;
  tileY: number;
  flipX: boolean;
  facing?: Facing;
  scale?: number;
  item: RoomItem;
};

/** 서버 배치를 화면에서 쓰는 모양으로 펼친다. 홈과 어드민용 방 보기가 같이 쓴다. */
export const fromServerPlacement = (sp: ServerPlacement): Placement => ({
  id: sp.id,
  itemId: sp.itemId,
  name: sp.item.name,
  spriteKey: sp.item.spriteKey,
  imageUrl: sp.item.imageUrl,
  category: sp.item.category,
  tileX: sp.tileX,
  tileY: sp.tileY,
  tileW: sp.item.tileW,
  tileH: sp.item.tileH,
  flipX: sp.flipX ?? false,
  facing: sp.facing ?? 'FRONT',
  scale: sp.scale ?? 1,
  affordances: sp.item.affordances,
  dynamicSlot: sp.item.dynamicSlot ?? null,
  surface: sp.item.surface ?? null,
  sideImageUrl: sp.item.sideImageUrl ?? null,
  sideTileW: sp.item.sideTileW ?? null,
  sideTileH: sp.item.sideTileH ?? null,
  backImageUrl: sp.item.backImageUrl ?? null,
  ...pixelFields(sp.item),
});

/** 아이템의 쿼터뷰 도트 정보만 — 배치를 만들거나 카탈로그로 다시 맞출 때 같이 옮긴다 */
export const pixelFields = (item: Pick<RoomItem, 'pixelArt' | 'footW' | 'footD' | 'anchorX' | 'anchorY'>) => ({
  pixelArt: item.pixelArt ?? false,
  footW: item.footW ?? null,
  footD: item.footD ?? null,
  anchorX: item.anchorX ?? null,
  anchorY: item.anchorY ?? null,
});

/** 기준점까지 갖춘 도트 가구인가 — 아니면(예전 그림) 방에 그리지 않는다 */
export const isPixelSprite = (p: Pick<Placement, 'pixelArt' | 'anchorX' | 'anchorY'>) =>
  !!p.pixelArt && p.anchorX != null && p.anchorY != null;

/** 꾸미기 시트에 보여 줄 수 있는 아이템 — 도트 무늬(벽지·바닥재)이거나 기준점까지 갖춘 도트 가구 */
export const isDotItem = (item: Pick<RoomItem, 'category' | 'pixelArt' | 'anchorX' | 'anchorY'>) =>
  item.category === 'WALLPAPER' || item.category === 'FLOORING' ? !!item.pixelArt : isPixelSprite(item);

export type Facing = 'FRONT' | 'SIDE' | 'BACK';

export const MAX_SCALE = 3;

/** 화면에서 차지하는 가로·세로 칸 — 원래 칸 수 × 배율 */
/**
 * 차지하는 칸 수. 크기 배율(scale)은 쓰지 않는다 — 키운 가구는 픽셀이 아기보다 2~3배 굵어져
 * 한 화면에 픽셀 크기가 섞인다(스타듀밸리처럼 모든 그림이 같은 픽셀 크기여야 깔끔하다).
 * 크기가 다른 가구가 필요하면 그림을 따로 만든다. 저장된 scale 값은 지우지 않고 무시만 한다.
 */
type Sized = Pick<Placement, 'tileW' | 'tileH' | 'facing' | 'sideImageUrl' | 'sideTileW' | 'sideTileH'>;
type Faced = Pick<Placement, 'facing' | 'sideImageUrl'>;
/** 오른쪽으로 놓였는가 — 오른쪽 그림이 없으면 방향 값이 남아 있어도 왼쪽으로 본다 */
export const isSide = (p: Faced) => p.facing === 'SIDE' && !!p.sideImageUrl;
/** 실제로 그려지는 방향 */
export const facingOf = (p: Faced): Facing => (isSide(p) ? 'SIDE' : 'FRONT');
export const wOf = (p: Sized) => (isSide(p) ? (p.sideTileW ?? p.tileW) : p.tileW);
export const hOf = (p: Sized) => (isSide(p) ? (p.sideTileH ?? p.tileH) : p.tileH);
/** 지금 방향의 그림 */
export const imageOf = (p: Pick<Placement, 'imageUrl'> & Faced) => (isSide(p) ? p.sideImageUrl! : p.imageUrl);

/**
 * 돌리기 버튼을 누를 때 다음 방향 — 왼쪽 ↔ 오른쪽. 좌우 반전은 그대로 둔다.
 * 오른쪽 그림이 없으면 null(돌리지 않고 뒤집기만 쓴다).
 */
export function nextTurn(p: Faced): Pick<Placement, 'facing'> | null {
  if (!p.sideImageUrl) return null;
  return { facing: isSide(p) ? 'FRONT' : 'SIDE' };
}

/**
 * 스프라이트 이미지 캐시.
 * 같은 가구를 둘 놓아도 그림은 한 번만 불러온다.
 */
const cache = new Map<string, HTMLImageElement>();
const pending = new Set<string>();
/** 그림을 새로 받을 때마다 1씩 오른다. 렌더 루프가 이 값이 바뀌면 방을 다시 그린다. */
export let spriteVersion = 0;

export function getSprite(url: string): HTMLImageElement | null {
  return cache.get(url) ?? null;
}

/** 아직 안 받은 그림을 받아 둔다. 렌더 루프는 동기라 미리 채워 놔야 한다. */
export function preloadSprites(urls: (string | null)[], onLoaded?: () => void) {
  for (const url of urls) {
    if (!url || cache.has(url) || pending.has(url)) continue;
    pending.add(url);
    const img = new Image();
    // Supabase Storage 는 다른 출처라 캔버스가 오염되지 않게 CORS 를 명시한다
    img.crossOrigin = 'anonymous';
    img.src = url;
    // onload 만 기다리면 첫 drawImage 때 메인 스레드에서 디코드가 일어나 그 프레임이 끊긴다.
    // decode() 로 디코드까지 끝낸 뒤 캐시에 넣어, 렌더 루프는 바로 그릴 수 있는 그림만 본다.
    img
      .decode()
      .then(() => {
        cache.set(url, img);
        spriteVersion++;
        onLoaded?.();
      })
      .catch(() => {
        /* 못 받은 그림은 자리 표시로 그려진다 */
      })
      .finally(() => pending.delete(url));
  }
}

/**
 * 도트 그림 원본을 캔버스로. 보간 없이 그대로 찍는다 — drawImage 할 때 방 픽셀 크기(그림 픽셀 ÷ ART)를 넘긴다.
 * 예전처럼 그림을 칸 크기에 맞춰 줄이거나 기울기를 고치지 않는다. 그림이 처음부터 규칙대로 그려져 있어야 한다.
 */
const pixelSprites = new Map<string, HTMLCanvasElement>();
export function getPixelSprite(url: string): HTMLCanvasElement | null {
  const hit = pixelSprites.get(url);
  if (hit) return hit;
  const img = cache.get(url);
  if (!img || !img.naturalWidth) return null;
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  c.getContext('2d')!.drawImage(img, 0, 0);
  pixelSprites.set(url, c);
  return c;
}

/** 쿼터뷰 도트 창문 — 하늘 칸을 지금 시간대·날씨로 칠한다 */
export function getPixelWindowSprite(url: string, sky: WindowSky, step = 0): HTMLCanvasElement | null {
  const sprite = getPixelSprite(url);
  const img = cache.get(url);
  if (!sprite || !img) return sprite;
  return paintWindowSky(url, img, sprite, sky, step);
}
