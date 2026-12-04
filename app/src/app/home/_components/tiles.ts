/**
 * 타일 격자 — 방의 모든 좌표가 기준으로 삼는 단위.
 *
 * 방의 논리 크기를 기기와 무관하게 고정하고, 화면에 맞추는 건 배율(scale)만 한다.
 * 씬 크기를 기기 뷰포트에서 계산하면 칸 수와 벽 경계가 기기마다 달라져,
 * 아이폰에서 꾸민 방이 웹·안드로이드에서 다르게 보인다.
 */

/** 타일 한 칸의 논리 픽셀. 에셋도 이 배수로 그린다. */
export const TILE = 16;

/** 방의 논리 크기(타일). 기기가 달라도 이 값은 변하지 않는다. */
export const ROOM_W_TILES = 12;
/** 보장하는 최소 세로 칸 수. 화면이 더 길면 바닥이 아래로 더 보이고, 거기까지 가구를 놓을 수 있다. */
export const ROOM_H_TILES = 20;

export const ROOM_W = ROOM_W_TILES * TILE; // 192
export const ROOM_H = ROOM_H_TILES * TILE; // 320

/**
 * 방(12칸) 좌우 밖으로 받는 칸 수와, 놓을 수 있는 세로 칸 상한. 서버(rooms.service)도 같은 값으로 받는다.
 * 쿼터뷰 방(isoRoom, 바닥 폭 384 = 24칸)은 칸 좌표 −6 ~ 18 을 차지하고, 끝에 붙인 가구 그림은 그보다 조금 더 나간다.
 */
export const PLACE_MARGIN_X = 10;
export const PLACE_MAX_ROWS = 60;

/**
 * 위에서 몇 줄이 벽인가. 톱다운 실내는 벽을 위쪽 띠로만 보여준다.
 * 화면에 보이는 영역(맨 위 TOP_HIDDEN 아래 ~ 화면 아래 끝, 폰에서 약 516px)에서 벽 1 : 바닥 3 이 되도록 맞춘 값.
 * 10칸에서 11칸으로 바꾸면서 저장된 배치는 모두 WALL_SHIFT 만큼 내렸다(서버 마이그레이션·브라우저 저장값).
 */
export const WALL_TILES = 11;
/** 벽을 10칸 → 11칸으로 늘리며 기존 배치를 내린 칸 수. 브라우저에 남은 예전 배치를 옮길 때 쓴다. */
export const WALL_SHIFT = 1;
export const FLOOR_TOP = WALL_TILES * TILE; // 160

/** 타일 좌표 → 캔버스 픽셀 좌표(왼쪽 위). */
export function tileToPx(offsetX: number, tx: number, ty: number) {
  return { x: offsetX + tx * TILE, y: ty * TILE };
}
