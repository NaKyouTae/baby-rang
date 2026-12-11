'use client';

import { useEffect, useRef, useState } from 'react';
import { TILE } from './tiles';
import {
  getPixelSprite,
  getPixelWindowSprite,
  getSprite,
  hOf,
  imageOf,
  isPixelSprite,
  isSide,
  preloadSprites,
  spriteVersion,
  wOf,
  type Placement,
} from './placements';
import { phaseAtHour, type WindowSky } from './windowSky';
import { layout, type Layout } from './scene';
import { affordancesOf } from './affordances';
import { Dust } from './roomEffects';
import {
  ART,
  ISO_ASSETS,
  ISO_HW,
  ROOM_OFFSET_X,
  WALL_H,
  WORLD_H,
  WORLD_W,
  cellOffset,
  cellRoom,
  drawIsoRoom,
  hitsRoom,
  isWallItem,
  isoRoom,
  openCells,
  roomHex,
  type CellPos,
  type IsoRoom,
  snapFloor,
  snapWallSprite,
} from './isoRoom';
import {
  HEAD_TOP,
  actorDepth,
  actorSprite,
  createActor,
  onFloor as keepOnFloor,
  createProp,
  dropActor,
  moveHeldActor,
  petActor,
  pickUpActor,
  propDepth,
  reactActor,
  attractActor,
  propSprite,
  updateActor,
  updateWorld,
  type Actor,
  type Prop,
  type Spot,
  type World,
} from './babyActor';
import { RES, type Affordance, type Buf, type DiaperVariant, type Gender, type RecordId } from './babySprite';
import { carryTarget } from './caretaker';
import { startTrip, tripPose, updateTrip, type MomTrip } from './momCarry';
import { MOM_CX, MOM_G, MOM_H, MOM_W, momFrame, type MomPose } from './momSprite';

/** 방에 나오는 아이 한 명. 다둥이면 여러 명이 같은 방에 함께 있다. */
export interface RoomKid {
  id: string;
  name: string;
  gender: string;
  months: number;
}

interface Props {
  kids: RoomKid[];
  /** 자리가 고정된 슬롯. 좌표가 없어 배치가 아니라 방의 속성이다. */
  wallpaperUrl: string | null;
  flooringUrl: string | null;
  /** 벽지·바닥재가 쿼터뷰 도트 무늬(1:1)인가. 아니면 예전 정사각 무늬로 보고 한 칸에 한 장씩 줄여 깐다. */
  wallpaperPixelArt?: boolean;
  flooringPixelArt?: boolean;
  placements: Placement[];
  /** 꾸미기 모드에서만 가구를 집을 수 있다. */
  editing: boolean;
  onMovePlacement: (id: string, tileX: number, tileY: number) => void;
  /**
   * 고른 가구 위쪽의 뒤집기 버튼. 좌우 반전.
   * 가구를 탭하면 고르기만 한다 — 탭마다 뒤집히면 고르려고 누르다 방향이 바뀌어 버린다.
   */
  onFlipPlacement: (id: string) => void;
  /** 뒤집기 버튼 오른쪽의 휴지통 버튼. 다시 놓을 수 있어 확인 없이 바로 치운다. */
  onRemovePlacement: (id: string) => void;
  onLongPressPlacement: (placement: Placement) => void;
  /** 바깥에서 고르게 할 가구. 바뀔 때마다 그 가구를 누른 것처럼 선택한다. */
  focusId?: string | null;
  onPet: () => void;
  /** 기록을 저장했을 때 아이들이 보여 줄 반응. key 가 바뀔 때마다 한 번 재생한다. */
  reaction?: RoomReaction | null;
  /** 날씨 창문(dynamicSlot = WEATHER) 밖에 칠할 하늘. 없으면 그림 그대로 그린다. */
  windowSky?: WindowSky;
  /** 가족의 방(셀)들 — 지금 보는 방(activeCell) 둘레에 벽지·바닥만 그린다 */
  cells?: CellShell[];
  activeCell?: CellPos;
  /** 다른 방을 누르면 그 방으로 옮긴다 */
  onSelectCell?: (cell: CellPos) => void;
  /** 꾸미기 중 빈 자리(+)를 누르면 방을 붙인다. 없으면 + 를 그리지 않는다. */
  onAddCell?: (cell: CellPos) => void;
  /** 방 하나를 붙이는 값(보석) — 빈 자리 단추에 보석 그림과 함께 적는다 */
  addCellPrice?: number;
  /** 설정·보석함처럼 화면 전체를 덮는 창이 떠 있다 — 그동안은 그리지 않고 캔버스도 화면에서 뺀다 */
  covered?: boolean;
}

type CellSurface = { imageUrl: string | null; pixelArt?: boolean } | null;
export type CellShell = {
  cellX: number;
  cellY: number;
  /** 메인 방 — 아이들이 지내는 방 */
  isMain?: boolean;
  wallpaper: CellSurface;
  flooring: CellSurface;
  placements: Placement[];
};

/**
 * 지금 보는 방 둘레에 그릴 것 — 다른 방(셀)과 방을 붙일 빈 자리.
 * dx·dy 는 지금 보는 방에서 떨어진 셀 거리. 방은 육각형(바닥 + 벽)끼리 맞대 있어 서로 겹치지 않는다.
 * placements 는 그 방의 가구를 그릴 자리에 맞춘 것 — 둘레 방도 꾸민 그대로 보인다.
 */
/** lift 는 지금 보는 방 기준으로 더 내려 그릴 높이 — 꾸미는 방이 떠 있는 만큼 둘레 방은 땅에 남는다 */
type Neighbor = {
  cell: CellPos;
  dx: number;
  dy: number;
  lift: number;
  shell: CellShell;
  placements: Placement[];
};
type CellScene = {
  others: Neighbor[];
  slots: { cell: CellPos; dx: number; dy: number; lift: number }[];
  /** 지금 보는 방이 떠 있는가(꾸미는 중) — 그 방 아래에 그림자를 깐다 */
  lifted: boolean;
  /**
   * 메인 방이 둘레에 있을 때(다른 방을 꾸미는 중) — 아이들은 메인 방에서 지내므로 메인 방을 이 자리(off)에
   * 아이·엄마·가구까지 살아 있는 그대로 그린다. behind 면 꾸미는 방보다 뒤(윗줄)라 먼저 그린다.
   */
  live: {
    off: { x: number; y: number };
    placements: Placement[];
    shell: CellShell;
    behind: boolean;
    /** 누르면 이 방으로 옮긴다 — 둘레 방 목록에서 빠지므로 따로 들고 있는다 */
    cell: CellPos;
    dx: number;
    dy: number;
    lift: number;
  } | null;
  key: string;
};

/**
 * 꾸미기에서 고른(지금 꾸미는) 방은 바닥에서 이만큼(방 픽셀) 떠 있다 — 아래 땅에 그림자를 깔아 공중에 뜬 것처럼 보인다.
 * 다른 방과 빈 자리는 땅에 붙어 있어, 어느 방을 꾸미는 중인지 한눈에 보인다. 홈에서는 모두 땅에 있다.
 */
const SELECTED_LIFT = 24;

/** 둘레 방·빈 자리의 isoRoom — 셀 거리만큼 옮기고 떠 있는 높이 차이(lift)만큼 내린다 */
function placedRoom(r: IsoRoom, dx: number, dy: number, lift: number): IsoRoom {
  const c = cellRoom(r, dx, dy);
  const at = (p: { x: number; y: number }) => ({ x: p.x, y: p.y + lift });
  return { cx: c.cx, back: at(c.back), left: at(c.left), right: at(c.right), front: at(c.front) };
}

export interface RoomReaction {
  key: number;
  /** 기록한 아이. 방에는 가족의 아이가 모두 있어 그 아이만 반응한다. 없으면 모두 반응한다. */
  kidId?: string;
  id: RecordId;
  variant: DiaperVariant;
}

/** 기록 반응을 보여 주는 시간 */
const REACTION_MS = 5000;

const isProp = (aff: Affordance[]) => aff.includes('ball') || aff.includes('walker');
/** 방금 놓은 아이템으로 치는 시간 — 이 동안 그 아이템을 쓰는 행동이 2.5배 자주 나온다 */
const NOVEL_MS = 30 * 60 * 1000;
/**
 * 엄마가 기지 못하는 아기를 업어 옮겨 주는 간격(ms) — [처음, 그다음 최소, 그다음 최대].
 * 로컬에서 바로 보려면 주소에 ?carry=fast 를 붙인다.
 */
const CARRY_GAP = [2 * 60_000, 3 * 60_000, 5 * 60_000] as const;
const CARRY_GAP_FAST = [5_000, 15_000, 25_000] as const;

/**
 * 그래픽 메모리를 잃은 화면을 새로 불러온다. 다시 불러와도 곧바로 또 잃으면 되풀이되지 않게 1분에 한 번까지만.
 */
const GRAPHICS_RELOAD_KEY = 'babyroom:graphics-reload-at';
function reloadAfterGraphicsLoss() {
  try {
    const last = Number(sessionStorage.getItem(GRAPHICS_RELOAD_KEY) ?? 0);
    if (Date.now() - last < 60_000) return;
    sessionStorage.setItem(GRAPHICS_RELOAD_KEY, String(Date.now()));
  } catch {
    // 저장소를 못 쓰면 되풀이를 막을 수 없어 다시 불러오지 않는다
    return;
  }
  window.location.reload();
}

/** 엄마 그림 — 자세마다 한 번 구워 둔다 */
const momCache = new Map<string, HTMLCanvasElement>();
function momImage(p: MomPose) {
  const key = `${p.facing}:${p.step}:${p.squat ?? 0}:${p.baby ?? ''}:${p.blink ? 1 : 0}`;
  let img = momCache.get(key);
  if (!img) {
    const buf: Buf = momFrame(p);
    img = document.createElement('canvas');
    img.width = buf.w;
    img.height = buf.h;
    img.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(buf.data), buf.w, buf.h), 0, 0);
    momCache.set(key, img);
  }
  return img;
}

/**
 * 렌더 루프 간격. 화면 주사율(60~120Hz)대로 매번 그리면 켜 두기만 해도 폰이 뜨거워진다.
 * 아기 그림은 1초에 6~12장(대부분 8장)이라 평소에는 1초 8번만 그린다. 손가락이 닿아 있을 때만 주사율대로 그린다.
 * iOS Safari 는 캔버스가 바뀔 때마다 다시 칠하는 비용이 커서, 1초 15번 남짓 그리던 때도 켜 두면 폰이 뜨거워졌다.
 * 평소에는 requestAnimationFrame 대신 타이머로 돈다 — rAF 를 걸어 두기만 해도 화면이 최고 주사율로 계속 갱신된다(특히 iOS).
 */
const FRAME_MS = 1000 / 8;
/** 바뀐 게 없어도 이 간격으로는 다시 그린다 — 창밖 시간대처럼 알림 없이 바뀌는 것을 놓치지 않게 */
const IDLE_REDRAW_MS = 1000;

/** 아기를 이만큼 꾹 누르면 들어 올린다(ms). 쓰다듬기(짧게 누르기)와 헷갈리지 않을 만큼. */
const PICK_UP_MS = 350;

/**
 * 화면을 떠났다 돌아와도 아이들이 하던 걸 이어서 하도록 아이·장난감 상태를 모듈에 들고 있는다.
 * 컴포넌트가 다시 마운트돼도 그대로고, 앱을 새로 열 때만 비워진다. 저장하지 않는다.
 * 시각은 모두 performance.now() 기준이라 그대로 이어 쓸 수 있다.
 */
const actorCache = new Map<string, { key: string; actor: Actor }>();
const propCache = new Map<string, { prop: Prop; tileX: number; tileY: number }>();

/**
 * 아이 방 캔버스.
 *
 * UI(카드·버튼·탭바)는 전부 DOM 으로 올라간다. 캔버스는 방·가구·아이만 그린다.
 * 둘을 한 캔버스에 그리면 한글 글자를 픽셀로 찍어야 하고, 접근성도 잃는다.
 */
export default function PixelScreen(props: Props) {
  const {
    kids,
    wallpaperUrl,
    flooringUrl,
    wallpaperPixelArt = false,
    flooringPixelArt = false,
    placements,
    editing,
    onMovePlacement,
    onFlipPlacement,
    onRemovePlacement,
    onLongPressPlacement,
    focusId = null,
    onPet,
    reaction,
    windowSky,
    cells,
    activeCell,
    onSelectCell,
    onAddCell,
    addCellPrice = 0,
    covered = false,
  } = props;

  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  /**
   * 화면(호스트) 크기. 방은 세계(WORLD_W × WORLD_H, 방 픽셀) 안 늘 같은 자리에 있고, 화면에 어디를 얼마나 크게
   * 보일지는 카메라(view)가 정한다 — 하보처럼 확대·축소하고 끌어 옮긴다.
   * w·h 세계 크기 · offsetX 세계 안에서 방(12칸)이 시작하는 x · viewW·viewH 화면 크기(CSS)
   * dpr 기기 픽셀 비율(3까지) · safeTop·safeBottom 위·아래 안전 영역(CSS)
   */
  const [size, setSize] = useState<{
    w: number;
    h: number;
    offsetX: number;
    viewW: number;
    viewH: number;
    dpr: number;
    safeTop: number;
    safeBottom: number;
  } | null>(null);
  /** 카메라 — n 확대 단계(그림 픽셀 하나 = 기기 픽셀 n 개), x·y 화면 왼쪽 위에 오는 세계 좌표(방 픽셀) */
  const [view, setViewState] = useState<View | null>(null);
  const viewRef = useRef<View | null>(null);
  const setView = (v: View) => {
    viewRef.current = v;
    setViewState(v);
  };
  // 가구는 쿼터뷰 방(isoRoom)의 바닥 격자 점이나 벽 격자에만 놓인다. 방은 어느 기기든 무대의 같은 자리라
  // 웹에서 놓은 가구가 앱에서도 같은 칸에 보인다. 칸 좌표는 방 왼쪽 끝이 0 이다.
  const offsetX = size?.offsetX ?? 0;

  // 드래그 중인 가구. 렌더 루프가 테두리를 그리려고 읽는다.
  const dragIdRef = useRef<string | null>(null);
  const dragOffsetRef = useRef({ tx: 0, ty: 0 });
  const longPressRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const movedRef = useRef(false);
  /** 가구를 누른 손가락 자리(CSS) — 손가락이 조금만 움직여도 옮기는 중으로 보고 꾹 누르기(지우기)를 막는다 */
  const dragStartRef = useRef({ x: 0, y: 0 });

  // 마지막으로 누른 가구. 크기 버튼을 그 위에 띄운다. 렌더 루프는 테두리를 그리려고 ref 로 읽는다.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedRef = useRef<string | null>(null);
  useEffect(() => {
    selectedRef.current = selectedId;
  }, [selectedId]);
  // 꾸미기를 끝내면 선택도 푼다
  if (!editing && selectedId) setSelectedId(null);
  // 시트에서 막 놓은 가구는 바로 선택해 둔다 — 크기·위치를 이어서 만지게.
  const [lastFocusId, setLastFocusId] = useState(focusId);
  if (focusId !== lastFocusId) {
    setLastFocusId(focusId);
    if (editing && focusId) setSelectedId(focusId);
  }

  const layoutRef = useRef<Layout | null>(null);
  const petRef = useRef<(nx: number, ny: number) => void>(() => {});
  /**
   * 아기 들어서 옮기기 — 아기를 꾹 누르면 들어 올리고, 끌어서 놓은 자리(가구)에 맞춰 내려놓는다.
   * 아기 목록·세계는 렌더 effect 안에 있어 함수로 넘겨받는다.
   */
  const babyRef = useRef<{
    at: (nx: number, ny: number) => Actor | null;
    pickUp: (a: Actor, nx: number, ny: number) => void;
    move: (a: Actor, nx: number, ny: number) => void;
    drop: (a: Actor) => void;
  } | null>(null);
  /** 누르고 있는 아기와 들어 올렸는지. 누른 자리에서 손가락이 많이 움직이면 들기를 취소한다. */
  // x·y 는 누른 자리(방 픽셀), cx·cy 는 같은 자리(CSS) — 들기 전에 끌면 그 자리부터 화면을 옮긴다
  const holdRef = useRef<{
    actor: Actor;
    x: number;
    y: number;
    cx: number;
    cy: number;
    picked: boolean;
    timer: ReturnType<typeof setTimeout> | null;
  } | null>(null);
  const reactRef = useRef<(r: RoomReaction) => void>(() => {});
  const attractRef = useRef<(itemId: string) => void>(() => {});

  // 기록 반응 — 기록한 아이만 반응한다
  useEffect(() => {
    if (reaction) reactRef.current(reaction);
  }, [reaction]);
  // 아이템을 막 놓으면 가장 가까운 아이가 그 아이템으로 다가가 쓰고, 도착하면 하트를 띄운다
  useEffect(() => {
    if (!focusId) return;
    // 한 프레임 뒤에 — 배치 목록(placementsRef)이 새 아이템으로 바뀐 다음이어야 찾을 수 있다
    const raf = requestAnimationFrame(() => attractRef.current(focusId));
    return () => cancelAnimationFrame(raf);
  }, [focusId]);

  // 렌더 루프는 아이 구성이 실제로 바뀔 때만 다시 세운다.
  // kids 배열은 렌더마다 새로 만들어져서 그대로 deps 에 넣으면 아이들이 계속 제자리로 돌아간다.
  const editingRef = useRef(editing);
  const coveredRef = useRef(covered);
  useEffect(() => {
    editingRef.current = editing;
  }, [editing]);
  useEffect(() => {
    coveredRef.current = covered;
  }, [covered]);

  // 처음 본 시각 — 화면을 연 뒤에 새로 놓인 아이템만 "새것"으로 친다. 저장하지 않는다.
  const firstSeenRef = useRef<Map<string, number> | null>(null);

  const kidsRef = useRef(kids);
  const kidsKey = kids.map((k) => `${k.id}:${k.gender}:${k.months}`).join('|');
  useEffect(() => {
    kidsRef.current = kids;
  }, [kids]);

  // 배치와 슬롯을 ref 로 들고 있는다. deps 에 넣으면 가구를 놓을 때마다
  // 렌더 루프가 다시 서면서 아이 위치가 초기화된다.
  const placementsRef = useRef(placements);
  // 가구 그림을 받으면 그 윤곽·비율로 자리를 다시 맞춘다(받기 전에는 대칭 틀로 붙여 둔다)
  const [spritesLoaded, setSpritesLoaded] = useState(0);
  useEffect(() => {
    // 긴 화면에서 아래쪽에 놓은 가구는 짧은 화면에선 방 밖에 있다. 그릴 때만 안으로 당긴다.
    // 격자에 안 맞는 배치(쿼터뷰 전에 놓은 것, 화면 밖으로 나간 것)는 그릴 때만 가장 가까운 격자에 붙인다
    // 도트 그림(기준점까지 갖춘 것)만 방에 놓는다. 예전 그림 아이템은 새 그림으로 바뀔 때까지 그리지도 집지도 않는다
    // (배치 데이터는 그대로 두므로 어드민에서 도트 그림으로 바꾸면 놓였던 자리에 다시 나타난다).
    placementsRef.current = placements.filter(isPixelSprite).map((p) => fitToRoom(p, offsetX));
    preloadSprites(
      placements.flatMap((p) => [p.imageUrl, p.sideImageUrl ?? null]),
      () => setSpritesLoaded((n) => n + 1),
    );
  }, [placements, offsetX, spritesLoaded]);

  // 창문 밖 하늘도 렌더 루프가 매 프레임 읽는다. 날씨가 바뀌어도 루프를 다시 세우지 않는다.
  const windowSkyRef = useRef(windowSky);
  useEffect(() => {
    windowSkyRef.current = windowSky;
  }, [windowSky]);

  const slotsRef = useRef({ wallpaperUrl, flooringUrl, wallpaperPixelArt, flooringPixelArt });
  useEffect(() => {
    slotsRef.current = { wallpaperUrl, flooringUrl, wallpaperPixelArt, flooringPixelArt };
    preloadSprites([wallpaperUrl, flooringUrl, ...ISO_ASSETS]);
  }, [wallpaperUrl, flooringUrl, wallpaperPixelArt, flooringPixelArt]);

  // 빈 자리 단추에 적는 값. 렌더 루프가 ref 로 읽는다(보석 그림도 미리 받아 둔다).
  const addCellPriceRef = useRef(addCellPrice);
  useEffect(() => {
    addCellPriceRef.current = addCellPrice;
    preloadSprites([GEM_ICON], () => setSpritesLoaded((n) => n + 1));
  }, [addCellPrice]);

  // 둘레 방과 빈 자리. 렌더 루프·손가락 처리가 ref 로 읽는다.
  const cellSceneRef = useRef<CellScene>({ others: [], slots: [], lifted: false, live: null, key: '' });
  const ax = activeCell?.x ?? 0;
  const ay = activeCell?.y ?? 0;
  const adding = editing && !!onAddCell;
  useEffect(() => {
    const list = cells ?? [];
    const lifted = editing;
    const activeLift = lifted ? SELECTED_LIFT : 0;
    const others = list
      .filter((c) => c.cellX !== ax || c.cellY !== ay)
      .map((c) => ({
        cell: { x: c.cellX, y: c.cellY },
        dx: c.cellX - ax,
        dy: c.cellY - ay,
        lift: activeLift,
        shell: c,
        placements: c.placements.filter(isPixelSprite).map((p) => fitToRoom(p, offsetX)),
      }))
      // 뒤(화면 위)에 있는 줄부터 — 키 큰 가구가 윗줄 방에 걸쳐도 앞줄이 위에 그려진다
      .sort((a, b) => a.dy - b.dy);
    const taken = [...list.map((c) => ({ x: c.cellX, y: c.cellY })), { x: ax, y: ay }];
    const slots = adding
      ? openCells(taken).map((c) => ({ cell: c, dx: c.x - ax, dy: c.y - ay, lift: activeLift }))
      : [];
    const main = others.find((o) => o.shell.isMain);
    const live = main
      ? {
          off: { x: cellOffset(main.dx, main.dy).x, y: cellOffset(main.dx, main.dy).y + main.lift },
          placements: main.placements,
          shell: main.shell,
          behind: main.dy < 0,
          cell: main.cell,
          dx: main.dx,
          dy: main.dy,
          lift: main.lift,
        }
      : null;
    cellSceneRef.current = {
      // 메인 방은 살아 있는 그대로 따로 그린다
      others: others.filter((o) => o !== main),
      slots,
      lifted,
      live,
      key: [
        ax,
        ay,
        lifted,
        ...others.map(
          (o) =>
            `${o.dx},${o.dy},${o.lift},${o.shell.wallpaper?.imageUrl},${o.shell.flooring?.imageUrl},` +
            o.placements.map((p) => `${p.id}:${p.tileX}:${p.tileY}:${p.flipX}:${p.facing}:${p.scale}`).join(';'),
        ),
        ...slots.map((c) => `+${c.dx},${c.dy}`),
      ].join('|'),
    };
    preloadSprites(
      others.flatMap((o) => [
        o.shell.wallpaper?.imageUrl ?? null,
        o.shell.flooring?.imageUrl ?? null,
        ...o.shell.placements.flatMap((p) => [p.imageUrl, p.sideImageUrl ?? null, p.backImageUrl ?? null]),
      ]),
      () => setSpritesLoaded((n) => n + 1),
    );
  }, [cells, ax, ay, adding, editing, offsetX, spritesLoaded]);

  // 다른 방으로 옮기면 그 방을 화면 가운데로 — 확대 단계는 그대로 둔다
  const [lastCell, setLastCell] = useState(`${ax},${ay}`);
  if (lastCell !== `${ax},${ay}`) {
    setLastCell(`${ax},${ay}`);
    if (size && view) setView(centerView(view.n, size));
  }
  // 꾸미기를 시작하거나 끝내면 첫 화면(메인 방이 가운데, 기본 확대)으로 — 메인 방이 늘 먼저 보이게
  const [lastEditing, setLastEditing] = useState(editing);
  if (lastEditing !== editing) {
    setLastEditing(editing);
    if (size) setView(homeView(size));
  }

  // 화면 크기와 상태바 높이를 잰다. 방을 어디에 얼마나 크게 보일지는 카메라(view)가 정한다.
  //
  // 상태바 높이는 앱(WKWebView·안드로이드 WebView)에서 첫 화면 때 0 이었다가 나중에 제 값이 되기도 한다.
  // 그래서 화면 크기뿐 아니라 상태바 높이를 재는 요소도 계속 지켜보고, 앱이 다시 보일 때도 다시 잰다.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    // env() 는 커스텀 속성 값으로 읽으면 풀리지 않을 수 있어 요소 높이로 잰다.
    const probe = document.createElement('div');
    probe.setAttribute('aria-hidden', 'true');
    probe.style.cssText = 'position:fixed;top:0;left:0;width:0;visibility:hidden;pointer-events:none;height:var(--safe-area-top)';
    document.body.appendChild(probe);
    let last: { width: number; height: number; safeTop: number } | null = null;
    const measure = () => {
      const r = host.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const safeTop = probe.getBoundingClientRect().height;
      // 1px 미만 흔들림(주소창·소수점 반올림)으로는 다시 그리지 않는다
      if (
        last &&
        Math.abs(last.width - r.width) < 1 &&
        Math.abs(last.height - r.height) < 1 &&
        Math.abs(last.safeTop - safeTop) < 1
      ) {
        return;
      }
      last = { width: r.width, height: r.height, safeTop };
      const safeCss = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-area-bottom'));
      const next = {
        w: WORLD_W,
        h: WORLD_H,
        offsetX: ROOM_OFFSET_X,
        viewW: r.width,
        viewH: r.height,
        // 너무 큰 캔버스는 무거워 기기 픽셀 비율 3배까지만 쓴다. 태블릿은 화면이 커서 1배로 그린다 —
        // 도트 그림이라 티가 거의 안 나고, 아이패드의 빠듯한 그래픽 메모리를 캔버스 하나에 13MB 씩 쓰지 않는다.
        dpr: Math.min(r.width, r.height) >= 600 ? 1 : Math.min(window.devicePixelRatio || 1, 3),
        safeTop,
        safeBottom: Number.isFinite(safeCss) ? safeCss : 0,
      };
      setSize(next);
      // 화면이 바뀌면 방 전체가 보이는 첫 단계로 돌아간다
      setView(homeView(next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(host);
    ro.observe(probe);
    // 백그라운드에서 돌아오거나 뒤로가기 캐시로 다시 보일 때는 크기 변화 알림이 안 올 수 있다
    const onShow = () => {
      if (document.visibilityState === 'visible') requestAnimationFrame(measure);
    };
    document.addEventListener('visibilitychange', onShow);
    window.addEventListener('pageshow', onShow);
    window.visualViewport?.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      document.removeEventListener('visibilitychange', onShow);
      window.removeEventListener('pageshow', onShow);
      window.visualViewport?.removeEventListener('resize', measure);
      probe.remove();
    };
  }, []);

  // 그래픽 메모리가 비워졌는지 살핀다. 아이패드는 메모리가 모자라면 큰 캔버스(그래픽 메모리에 올라간 것)의
  // 내용을 지우는데, 그러면 방·가구 그림 재료가 비어 아기만 남고 버튼 그림도 빠진 채로 멈춘다.
  // 같은 크기의 시험 캔버스를 하나 칠해 두고, 그게 비면 화면을 새로 불러온다.
  useEffect(() => {
    const probe = document.createElement('canvas');
    // 작은 캔버스는 그래픽 메모리에 올라가지 않아 지워지지 않는다 — 방 그림 재료만큼 크게 만든다
    probe.width = 512;
    probe.height = 512;
    const pc = probe.getContext('2d');
    if (!pc) return;
    pc.fillStyle = '#000';
    pc.fillRect(0, 0, probe.width, probe.height);
    const check = () => {
      if (document.visibilityState !== 'visible') return;
      if (pc.getImageData(0, 0, 1, 1).data[3] === 0) reloadAfterGraphicsLoss();
    };
    const timer = setInterval(check, 5000);
    document.addEventListener('visibilitychange', check);
    const canvas = canvasRef.current;
    canvas?.addEventListener('contextlost', reloadAfterGraphicsLoss);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      canvas?.removeEventListener('contextlost', reloadAfterGraphicsLoss);
    };
  }, [size]);

  useEffect(() => {
    if (!size) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    // 아래 탭바는 카메라가 피하므로 바닥은 세계 끝까지 쓴다
    const L: Layout = layout(size.w, size.h, 0, size.offsetX);
    layoutRef.current = L;

    const room = isoRoom(L.offsetX);
    // 도트 격자의 원점 — 벽·바닥 그림의 왼쪽 위. 가구·아기·엄마를 모두 여기서 1/ART 간격으로 맞춘다.
    const gridX = room.left.x;
    const gridY = room.back.y - WALL_H;
    // 바닥이 시작하는 높이(두 벽이 만나는 모서리 밑)
    const wallBottom = room.back.y;

    // 이미 방에 있던 아이는 하던 행동과 자리를 그대로 이어 간다. 방 크기가 바뀌었으면 안쪽으로만 당긴다.
    // 처음 들어온 아이는 방 안 아무 데서나 시작한다. 다둥이는 가로 구간을 나눠 서로 겹치지 않게 둔다.
    const list = kidsRef.current;
    const { x0, x1, y0, y1 } = L.walk;
    const keep = (v: number, a: number, b: number) => Math.min(Math.max(v, a), Math.max(a, b));
    const band = (x1 - x0) / list.length;
    const babies = list.map((k, i) => {
      const key = `${k.gender}:${k.months}`;
      const cached = actorCache.get(k.id);
      if (cached && cached.key === key) {
        const a = cached.actor;
        // 사각형 안으로 당긴 뒤 바닥 마름모 안으로 한 번 더 — 사각형 귀퉁이는 방 밖이다
        ({ x: a.x, y: a.y } = keepOnFloor(L.walk, keep(a.x, x0, x1), keep(a.y, y0, y1)));
        ({ x: a.tx, y: a.ty } = keepOnFloor(L.walk, keep(a.tx, x0, x1), keep(a.ty, y0, y1)));
        return a;
      }
      // 시작 자리 — 가로 구간을 나눠 고르고 바닥 마름모 안으로 당긴다(사각형 귀퉁이에서 시작하면 방 밖에 앉아 있다)
      const { x, y } = keepOnFloor(
        L.walk,
        x0 + band * (i + 0.2 + Math.random() * 0.6),
        y0 + (y1 - y0) * (0.2 + Math.random() * 0.6),
      );
      // 다 같이 한꺼번에 움직이면 군무처럼 보인다. 첫 행동 선택을 아이마다 어긋나게 둔다.
      const actor = createActor(k.months, k.gender, x, y, performance.now() + i * 700 + Math.random() * 1500);
      actorCache.set(k.id, { key, actor });
      return actor;
    });
    for (const id of actorCache.keys()) if (!list.some((k) => k.id === id)) actorCache.delete(id);
    // 방에서 빠진 아이가 쥐고 있던 장난감은 내려놓는다
    for (const { prop } of propCache.values()) {
      if (prop.heldBy && !babies.includes(prop.heldBy)) {
        prop.heldBy = null;
        prop.locked = false;
      }
    }

    /**
     * 아기가 쓸 수 있는 아이템. 꾸미기로 바뀔 수 있어 매 프레임 배치에서 다시 만든다.
     *   붙잡기·러그·장난감 — 놓인 자리가 그대로 행동 장소다.
     *   공·보행기 — 아기가 움직이면 같이 움직이는 물체. 위치는 화면에서만 바뀌고 저장하지 않는다.
     */
    const props = propCache;
    const world: World = { bounds: L.walk, spots: [], props: [], novel: new Set() };
    /** 아이들이 지내는 방(메인 방)의 가구 — 다른 방을 꾸미는 중이면 둘레에 있는 메인 방의 가구다 */
    const livePlacements = () => cellSceneRef.current.live?.placements ?? placementsRef.current;
    const syncWorld = (now: number) => {
      const seen = firstSeenRef.current ?? new Map<string, number>();
      const fresh = !firstSeenRef.current;
      firstSeenRef.current = seen;
      const spots: Spot[] = [];
      const live: Prop[] = [];
      world.novel.clear();
      for (const p of livePlacements()) {
        if (!seen.has(p.id)) seen.set(p.id, fresh ? 0 : now);
        if (now - seen.get(p.id)! < NOVEL_MS && seen.get(p.id)! > 0) world.novel.add(p.id);
        const aff = affordancesOf(p);
        // 벽에 건 것(창문·액자)은 아기가 쓰지 않는다
        if (!aff.length || isWallItem(p)) continue;
        let x0 = L.offsetX + p.tileX * TILE;
        let x1 = x0 + wOf(p) * TILE;
        let y0 = p.tileY * TILE;
        let y1 = (p.tileY + hOf(p)) * TILE;
        const box = { x0, x1, y0, y1 };
        let lie: Spot['lie'];
        let foot: Spot['foot'];
        // 도트 가구는 차지하는 바닥 칸(어드민에서 정한 footW·footD)의 둘레 사각형을 쓴다 — 그림 테두리는 투명 여백까지 넓다
        if (isPixelSprite(p)) {
          const f = frameOf(p);
          const fx = x0 + f.fx;
          const fy = y0 + f.fy;
          x0 = fx - f.toLeft;
          x1 = fx + f.toRight;
          y0 = fy - (f.toLeft + f.toRight) / 2;
          y1 = fy;
          foot = { x: fx, y: fy, left: f.toLeft, right: f.toRight };
          if (aff.includes('bed')) {
            // 아기는 발자국 마름모 가운데 위, 매트리스 높이에 긴 변을 따라 사선으로 눕는다.
            // 매트리스 높이는 침대 뒤 꼭짓점 높이(난간 끝)의 절반쯤 — 몸이 앞 난간 뒤로 쏙 들어가 보인다.
            const src = imageOf(p);
            const img = src ? getPixelSprite(src) : null;
            const back = img ? railHeight(img, (f.fy - (f.toLeft + f.toRight) / 2) * ART) / ART : 16;
            lie = {
              x: fx + (f.toRight - f.toLeft) / 2,
              y: fy - (f.toLeft + f.toRight) / 4 - back * 0.5,
              dir: f.toRight > f.toLeft ? 1 : f.toRight < f.toLeft ? -1 : p.flipX ? 1 : -1,
            };
          }
        }
        // 벽에 걸렸거나 하단 UI 에 가린 아이템은 쓸 수 없다
        if (y1 < wallBottom + 4 || y0 > L.walk.y1) continue;
        if (isProp(aff)) {
          let entry = props.get(p.id);
          // 꾸미기로 옮겼거나 꾸미는 중이면 놓인 자리로 되돌린다
          if (!entry || entry.tileX !== p.tileX || entry.tileY !== p.tileY || editingRef.current) {
            const prop = entry?.prop ?? createProp(p.id, aff.includes('ball') ? 'ball' : 'walker', 0, 0);
            prop.x = (x0 + x1) / 2;
            prop.y = Math.min(y1, L.walk.y1);
            prop.vx = prop.vy = 0;
            entry = { prop, tileX: p.tileX, tileY: p.tileY };
            props.set(p.id, entry);
          }
          live.push(entry.prop);
          continue;
        }
        const spot = {
          id: p.id,
          aff,
          x0: Math.max(x0, L.walk.x0),
          x1: Math.min(x1, L.walk.x1),
          y0: Math.max(y0, wallBottom),
          y1: Math.min(y1, L.walk.y1),
          // 침대에서는 그림 칸 전체로 매트리스 위치를 잡고, 반전해 놓았으면 머리도 반대로 둔다
          box,
          flip: p.flipX,
          // 옆으로 돌려 놓은 가구 — 침대는 세로로 눕고, 붙잡기·의자는 앞면 쪽에서 옆모습으로 쓴다
          side: isSide(p),
          lie,
          foot,
        };
        if (spot.x1 - spot.x0 >= 8) spots.push(spot);
      }
      for (const id of props.keys()) if (!live.some((pr) => pr.id === id)) props.delete(id);
      world.spots = spots;
      // 꾸미는 중에는 공·보행기를 가구처럼 집어 옮길 수 있어야 해서 아이들에게 내주지 않는다.
      // 가지고 놀던 아이는 장난감이 사라진 것으로 보고 다른 행동으로 넘어간다.
      world.props = editingRef.current ? [] : live;
    };
    const hearts: { x: number; y: number; at: number }[] = [];
    /** 아이마다 마지막으로 하트를 띄운 도착 시각 — 같은 도착에 하트가 두 번 뜨지 않게 */
    const cheered = new WeakMap<Actor, number>();
    const dust = new Dust();
    /**
     * 엄마 — 아직 기지 못하는 아기를 때맞춰 포대기로 업어 다른 자리로 옮겨 준다(momCarry).
     *   낮에는 3~5분마다 러그·침대·빈 바닥 중 한 곳으로, 밤에는 침대로.
     *   잠 기록을 저장하면 반응이 끝난 뒤 바로 침대로 옮긴다(이건 기어다니는 아기도).
     *   엄마는 한 명이라 한 번에 한 아이만 옮긴다. 그동안 옮길 차례가 된 아이는 엄마가 나간 뒤 옮긴다.
     */
    const carries = new Map<Actor, MomTrip>();
    const fastCarry = new URLSearchParams(location.search).get('carry') === 'fast';
    const gap = fastCarry ? CARRY_GAP_FAST : CARRY_GAP;
    const carryNext = new Map<Actor, number>();
    const wantBed = new Set<Actor>();
    const t0 = performance.now();
    for (const b of babies) carryNext.set(b, t0 + gap[0] * (0.7 + Math.random() * 0.6));
    const scheduleCarries = (now: number) => {
      if (editingRef.current || carries.size) return;
      for (const b of babies) {
        if (b.held || b.reaction) continue;
        const sleepy = wantBed.has(b);
        const due = !b.locomotion && now >= (carryNext.get(b) ?? Infinity);
        if (!sleepy && !due) continue;
        // 밤에 이미 침대에서 자는 아기는 그대로 둔다
        const bedOnly = sleepy || !!world.night;
        const to = bedOnly && b.inBed ? null : carryTarget(b, world, bedOnly);
        wantBed.delete(b);
        carryNext.set(b, now + gap[1] + Math.random() * (gap[2] - gap[1]));
        if (to) {
          carries.set(b, startTrip(b, to, now, world, L.w));
          return;
        }
      }
    };
    /** 가구별 지금 불투명도 — 아이를 가리면 서서히 흐려졌다가 아이가 나오면 서서히 돌아온다 */
    const fade = new Map<string, number>();
    // 로컬에서 창밖 시간대를 확인하려고 주소에 ?hour=21 처럼 시각을 줄 수 있다(화면 연출만 바뀐다)
    const hourParam = Number(new URLSearchParams(location.search).get('hour'));
    const hourOverride = Number.isFinite(hourParam) && location.search.includes('hour=') ? hourParam : null;
    /** 기거나 걷는 행동 — 발밑에 먼지가 인다(빠를수록 자주) */
    const DUST_GAP: Record<string, number> = { crawl: 260, cruise: 300, toddle: 220, walk: 240, run: 140, pushWalker: 220 };

    // 쓰다듬기 — 누른 곳에서 가장 가까운 아이가 반응한다
    petRef.current = (nx, ny) => {
      const mid = HEAD_TOP / 2;
      let near = babies[0];
      for (const b of babies) {
        if (Math.hypot(b.x - nx, b.y - mid - ny) < Math.hypot(near.x - nx, near.y - mid - ny)) near = b;
      }
      if (!near) return;
      hearts.push({ x: near.x, y: near.y, at: performance.now() });
      petActor(near, performance.now());
    };
    // 들어서 옮기기 — 손가락 아래(발 위치는 손가락보다 조금 아래)를 따라간다
    const HOLD_DROP = 6;
    const feet = (nx: number, ny: number) => ({ x: nx, y: ny + HOLD_DROP });
    babyRef.current = {
      // 누른 곳에 그려진 아기 — 앞(아래)에 있는 아기부터
      at: (nx, ny) => {
        const hit = babies
          .filter((b) => !carries.has(b))
          .filter((b) => {
            const { left, top, width, height } = actorSprite(b);
            return nx >= left + 4 && nx <= left + width - 4 && ny >= top + 4 && ny <= top + height;
          })
          .sort((a, b) => actorDepth(b) - actorDepth(a));
        return hit[0] ?? null;
      },
      pickUp: (a, nx, ny) => {
        pickUpActor(a);
        const f = feet(nx, ny);
        moveHeldActor(a, f.x, f.y);
      },
      move: (a, nx, ny) => {
        const f = feet(nx, ny);
        moveHeldActor(a, f.x, f.y);
      },
      drop: (a) => {
        const now = performance.now();
        syncWorld(now);
        dropActor(a, now, world);
        hearts.push({ x: a.x, y: a.y, at: now });
      },
    };
    attractRef.current = (itemId) => {
      const p = placementsRef.current.find((q) => q.id === itemId);
      if (!p) return;
      const cx = L.offsetX + (p.tileX + wOf(p) / 2) * TILE;
      const cy = (p.tileY + hOf(p)) * TILE;
      const free = babies.filter((b) => !carries.has(b) && !b.held && !b.reaction);
      if (!free.length) return;
      const near = free.reduce((m, b) => (Math.hypot(b.x - cx, b.y - cy) < Math.hypot(m.x - cx, m.y - cy) ? b : m));
      const now = performance.now();
      // 장식이면 그 자리에서 하트만 띄운다
      if (!affordancesOf(p).length) {
        hearts.push({ x: near.x, y: near.y, at: now });
        return;
      }
      if (near.locomotion) {
        // 스스로 움직이는 아기는 걸어가거나 기어간다
        attractActor(near, itemId);
        return;
      }
      // 아직 못 기는 아기는 엄마가 아이템 위로 업어 옮겨 준다. 내려놓으면 그 아이템을 쓰고 하트가 뜬다.
      // 엄마가 다른 아이를 옮기는 중이면 하트만 띄운다.
      if (carries.size) {
        hearts.push({ x: near.x, y: near.y, at: now });
        return;
      }
      // 엄마가 걸어오는 동안 다른 행동으로 넘어가지 않게 붙잡아 둔다
      near.prefer = itemId;
      near.until = now + 12000;
      carries.set(near, startTrip(near, { x: cx, y: (p.tileY + hOf(p) * 0.6) * TILE }, now, world, L.w));
    };
    reactRef.current = (r) => {
      const now = performance.now();
      for (const [i, b] of babies.entries()) {
        if (r.kidId && list[i].id !== r.kidId) continue;
        // 보호자가 옮기는 중이거나 사용자가 들고 있으면 반응은 건너뛴다
        if (carries.has(b) || b.held) continue;
        reactActor(b, r.id, r.variant, now, REACTION_MS);
        if (r.id === 'sleep') wantBed.add(b);
      }
    };

    let raf = 0;
    let timer = 0;
    let prev = performance.now();

    // 손가락이 닿아 있는 동안(가구·아기 끌기, 화면 옮기기·집기)은 주사율대로 그려 손을 바로 따라가게 한다
    const touching = new Set<number>();
    /** 다음 차례 예약 — 손가락이 닿아 있으면 다음 화면 갱신에, 아니면 FRAME_MS 뒤에. 화면이 안 보이면 멈춘다. */
    const schedule = () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      if (document.hidden) return;
      if (touching.size) raf = requestAnimationFrame(loop);
      else timer = window.setTimeout(() => loop(performance.now()), FRAME_MS);
    };
    const onTouchStart = (e: PointerEvent) => {
      touching.add(e.pointerId);
      schedule();
    };
    const onTouchEnd = (e: PointerEvent) => touching.delete(e.pointerId);
    // 앱이 백그라운드에 갔다가 돌아오면 다시 돈다(타이머는 rAF 와 달리 안 보일 때도 돌아 직접 멈춘다)
    const onVisibility = () => {
      if (document.hidden) return;
      prev = performance.now();
      schedule();
    };
    canvas.addEventListener('pointerdown', onTouchStart);
    canvas.addEventListener('pointerup', onTouchEnd);
    canvas.addEventListener('pointercancel', onTouchEnd);
    document.addEventListener('visibilitychange', onVisibility);

    /**
     * 지난번에 그린 장면과 같은가. 아기 그림·자리, 카메라, 배치, 고른 가구 등이 그대로면 다시 그리지 않는다.
     * 그림(캔버스)은 문자열로 못 바꿔 객체마다 번호를 붙여 비교한다.
     */
    const ids = new WeakMap<object, number>();
    let nextId = 0;
    const idOf = (o: object | null | undefined) => {
      if (!o) return 0;
      let id = ids.get(o);
      if (id == null) ids.set(o, (id = ++nextId));
      return id;
    };
    let lastDraw = 0;
    let lastScene = '';
    /** 가구가 흐려지거나 돌아오는 중인가 — 끝날 때까지는 계속 그린다 */
    let fading = false;
    const sceneKey = (now: number, v: View) => {
      const parts: (string | number | boolean | null)[] = [
        v.n,
        v.x,
        v.y,
        idOf(placementsRef.current),
        idOf(slotsRef.current),
        cellSceneRef.current.key,
        idOf(windowSkyRef.current),
        spriteVersion,
        editingRef.current,
        selectedRef.current,
        dragIdRef.current,
      ];
      for (const b of babies) {
        const s = actorSprite(b);
        parts.push(idOf(s.img), s.left, s.top, s.flip);
      }
      for (const { prop } of props.values()) parts.push(prop.x, prop.y, prop.flip, prop.roll);
      // 창문 하늘은 150ms 마다 구름·비가 움직인다
      if (
        [...placementsRef.current, ...livePlacements()].some(
          (p) => p.category === 'WINDOW' || p.dynamicSlot === 'WEATHER',
        )
      ) {
        parts.push(Math.floor(now / 150));
      }
      return parts.join('|');
    };

    const loop = (now: number) => {
      schedule();
      // 탭 전환 등으로 프레임이 크게 벌어져도 순간이동하지 않게 묶는다(평소 간격 FRAME_MS 보다는 넉넉하게)
      const dt = Math.min(0.2, (now - prev) / 1000);
      prev = now;
      // 가려진 방은 그리지 않는다. 아이패드는 그래픽 메모리 한도(300MB)가 빠듯해, 덮은 창과 방을 함께 그리다가
      // 그래픽 프로세스가 꺼졌다 켜지기를 되풀이하며 화면이 하얗게 멈췄다.
      if (coveredRef.current) return;

      syncWorld(now);
      // 밤(저녁 8시~아침 7시)에는 침대에서 자는 일이 훨씬 잦다
      const hour = new Date().getHours();
      world.night = hour >= 20 || hour < 7;
      // 꾸미는 동안에도 아이들은 논다. 공·보행기만 놓인 자리에 고정해 집어 옮길 수 있게 한다(syncWorld).
      updateWorld(world, dt);
      scheduleCarries(now);
      for (const [b, c] of carries) if (updateTrip(c, now, dt, world)) carries.delete(b);
      for (const b of babies) {
        updateActor(b, now, dt, world);
        // 방금 놓은 아이템에 도착했다 — 하트
        if (b.cheerAt && cheered.get(b) !== b.cheerAt) {
          cheered.set(b, b.cheerAt);
          hearts.push({ x: b.x, y: b.y, at: now });
        }
        const gap = DUST_GAP[b.act];
        if (b.moving && !b.reaction && gap) dust.step(b, b.x, b.y, now, gap);
      }

      // 캔버스는 화면 크기 그대로 기기 해상도다. 좌표는 전부 방(세계) 픽셀로 쓰고 여기서 한 번 키운다.
      // 카메라 — 그림 픽셀 하나가 캔버스(기기) 픽셀 n 개가 되게 키우고, 옮긴 거리도 캔버스 픽셀 정수로 맞춘다
      const v = viewRef.current;
      if (!v) return;
      // 그대로인 장면은 건너뛴다(아기가 자는 동안 등). 엄마·하트·먼지가 움직이는 동안은 계속 그린다.
      const scene = sceneKey(now, v);
      const busy = fading || carries.size > 0 || hearts.length > 0 || dust.active;
      if (!busy && scene === lastScene && now - lastDraw < IDLE_REDRAW_MS) return;
      lastScene = scene;
      const drawDt = Math.min(0.1, (now - lastDraw) / 1000);
      lastDraw = now;
      fading = false;
      const k = v.n * ART;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(k, 0, 0, k, -Math.round(v.x * k), -Math.round(v.y * k));
      ctx.imageSmoothingEnabled = false;

      const slots = slotsRef.current;

      // 둘레 방(셀) — 벽지·바닥·가구까지 꾸민 그대로. 아이는 없어 가구를 놓은 순서대로만 그린다.
      // 방 자리만큼 옮겨 그리면 지금 보는 방과 같은 좌표(칸 좌표·도트 격자)를 그대로 쓸 수 있다.
      const cellScene = cellSceneRef.current;
      const surface = (s: CellSurface) => (s?.imageUrl ? { url: s.imageUrl, pixelArt: s.pixelArt ?? false } : null);
      const cellClock = new Date();
      const cellSky = phaseAtHour(hourOverride ?? cellClock.getHours() + cellClock.getMinutes() / 60);
      for (const o of cellScene.others) {
        const off = cellOffset(o.dx, o.dy);
        ctx.save();
        ctx.translate(off.x, off.y + o.lift);
        drawIsoRoom(ctx, room, getSprite, surface(o.shell.wallpaper), surface(o.shell.flooring));
        drawStillFurniture(ctx, room, L.offsetX, o.placements, cellSky, now);
        ctx.restore();
      }
      for (const c of cellScene.slots) drawOpenCell(ctx, placedRoom(room, c.dx, c.dy, c.lift), addCellPriceRef.current);
      if (cellScene.lifted) drawFloatShadow(ctx, placedRoom(room, 0, 0, SELECTED_LIFT));

      // 쿼터뷰 방 — 벽 두 면·바닥에 고른 벽지·바닥재 무늬를 1:1 로 깐다(면마다 밝기가 다르다). 방 밖은 비워 둔다.
      const drawRoomShell = () =>
        drawIsoRoom(
          ctx,
          room,
          getSprite,
          slots.wallpaperUrl ? { url: slots.wallpaperUrl, pixelArt: slots.wallpaperPixelArt } : null,
          slots.flooringUrl ? { url: slots.flooringUrl, pixelArt: slots.flooringPixelArt } : null,
        );
      // 다른 방을 꾸미는 중 — 꾸미는 방은 가구만 놓인 그대로 그리고, 아이들이 있는 메인 방은 그 자리로 옮겨 아래를 그대로 그린다.
      // 앞뒤가 맞게 메인 방이 뒤(윗줄)에 있으면 꾸미는 방을 나중에, 아니면 먼저 그린다.
      const live = cellScene.live;
      const drawEdited = () => {
        drawRoomShell();
        drawStillFurniture(
          ctx,
          room,
          L.offsetX,
          placementsRef.current,
          cellSky,
          now,
          dragIdRef.current ?? selectedRef.current,
        );
      };
      if (live) {
        if (!live.behind) drawEdited();
        ctx.save();
        ctx.translate(live.off.x, live.off.y);
        drawIsoRoom(ctx, room, getSprite, surface(live.shell.wallpaper), surface(live.shell.flooring));
      } else {
        drawRoomShell();
      }
      // 발밑 먼지 — 바닥 높이라 가구·아기보다 먼저 그린다
      dust.draw(ctx, now, ART, gridX, gridY);

      /**
       * 그리기 순서.
       *   가구끼리는 바닥에서 뒤(화면 위)에 놓인 것부터 — 앞쪽 가구가 뒤쪽 가구를 가린다(drawOrder).
       *   아기·공·보행기는 겹친 가구와 발 위치로 앞뒤를 정한다. 가구 아랫변이 발보다 앞(화면 아래)이면
       *   그 가구가 아기를 가리므로 그 가구 바로 앞 순서에 끼워 넣는다.
       *   러그는 밟고 지나가는 것이라 항상 맨 아래.
       */
      type Rect = { x0: number; y0: number; x1: number; y1: number };
      const overlap = (a: Rect, b: Rect) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
      const furniture: { id: string; base: number; rect: Rect; draw: () => void }[] = [];
      const dynamics: { depth: number; rect: Rect; after?: string; draw: () => void }[] = [];
      const all = livePlacements();
      // 창밖 시간대 — 밤·노을은 창문 하늘로만 보여 준다(확인용 ?hour= 도 먹는다)
      const clock = new Date();
      const hourNow = hourOverride ?? clock.getHours() + clock.getMinutes() / 60;
      const skyPhase = phaseAtHour(hourNow);
      const ordered = drawOrder(all);
      // 꾸미는 동안에는 아기·엄마를 그리지 않는다 — 가구를 가려 고르고 옮기기 어렵다
      const showActors = !editingRef.current;
      // 아이 몸이 차지하는 자리(그림 칸보다 좁게 — 머리부터 발까지). 앞쪽 가구가 이 자리를 덮으면 그 가구를 흐리게 한다.
      // 스타듀밸리처럼 캐릭터를 가리는 앞쪽 물체만 반투명해져, 가구 뒤로 간 아이가 사라지지 않는다.
      const bodies = (showActors ? babies : [])
        .filter((b) => !b.inBed && !carries.get(b)?.loaded)
        .map((b) => ({ x0: b.x - 7, x1: b.x + 7, y0: b.y - 24, y1: b.y, depth: actorDepth(b), spot: b.spot?.id as string | undefined }));
      if (showActors) for (const m of carries.values()) bodies.push({ x0: m.x - 8, x1: m.x + 8, y0: m.y - 50, y1: m.y, depth: m.y, spot: undefined });

      for (const p of ordered) {
        // 공·보행기는 지금 위치에 따로 그린다
        const moving = props.get(p.id);
        if (moving && !editingRef.current) {
          const pr = moving.prop;
          const src = imageOf(p);
          const { pw, dh: ph } = frameOf(p);
          const img = src ? getPixelSprite(src) : null;
          const flip = pr.flip !== p.flipX;
          // 아이템 그림이 없으면 코드로 그린 공·보행기를 쓴다
          const sp = img ? null : propSprite(pr);
          const left = sp ? sp.left : onGrid(pr.x - pw / 2, gridX);
          const top = sp ? sp.top : onGrid(pr.y - ph, gridY);
          const w = sp ? sp.width : pw;
          const h = sp ? sp.img.height : ph;
          dynamics.push({
            depth: propDepth(pr),
            rect: { x0: left, y0: top, x1: left + w, y1: top + h },
            draw: () => (sp ? drawFlipped(ctx, sp.img, left, top, w, sp.flip) : drawFlipped(ctx, img!, left, top, w, flip, h)),
          });
          continue;
        }
        // 틀 아랫변에 맞춰 그림 원래 비율대로 그린다(틀 칸 수대로 늘리면 쿼터뷰 기울기가 어긋난다)
        const frame = frameOf(p);
        const px0 = L.offsetX + p.tileX * TILE;
        const pw = frame.pw;
        const ph = frame.dh;
        const py0 = p.tileY * TILE + frame.ph - ph;
        // 창문 밖 하늘 — 모든 창문이 지금 시간대(낮·노을·밤)로 칠해진다. 날씨는 날씨 창문만 따른다(나머지는 맑음).
        const isWindow = p.category === 'WINDOW' || p.dynamicSlot === 'WEATHER';
        const sky: WindowSky = {
          condition: p.dynamicSlot === 'WEATHER' ? (windowSkyRef.current?.condition ?? 'clear') : 'clear',
          phase: skyPhase,
        };
        // 옆으로 놓았으면 옆모습 그림을 쓴다(왼쪽을 보면 flipX 로 뒤집는다)
        const src = imageOf(p);
        const img = !src
          ? null
          : isWindow
            ? getPixelWindowSprite(src, sky, Math.floor(now / 150))
            : getPixelSprite(src);
        const dragging = dragIdRef.current === p.id || selectedRef.current === p.id;
        // 벽에 건 것은 오른쪽 벽이면 왼쪽 벽용 그림을 뒤집어 그린다
        const wall = isWallItem(p) ? wallOf(p, px0, room.cx) : null;
        // 바닥 가구는 발자국 앞 꼭짓점이 앞뒤 기준이다(그림 틀 아래에 투명 여백이 있다)
        const base = !wall ? py0 + frame.fy : p.tileY * TILE + frame.ph;
        const rect = { x0: px0, y0: py0, x1: px0 + pw, y1: py0 + ph };
        // 이 가구가 아이보다 앞(아랫변이 발보다 아래)에 있고 아이 몸을 덮는가. 앉거나 올라탄 그 가구는 빼고.
        const covers =
          p.category !== 'RUG' && bodies.some((o) => o.spot !== p.id && base > o.depth && overlap(rect, o));
        const alpha0 = fade.get(p.id) ?? 1;
        const target = covers ? 0.45 : 1;
        // 그리기를 건너뛴 사이 흐른 시간만큼 따라간다(그리는 간격이 일정하지 않다)
        const alpha = alpha0 + (target - alpha0) * Math.min(1, drawDt * 8);
        fade.set(p.id, alpha);
        if (Math.abs(target - alpha) > 0.01) fading = true;
        furniture.push({
          id: p.id,
          base: p.category === 'RUG' ? -Infinity : base,
          rect,
          draw: () => {
            // 고르거나 옮기는 가구는 자리(바닥 발자국·벽에 건 자리)를 칠하고 그림을 띄운다
            const lift = dragging ? drawPickedBase(ctx, !!wall, px0, py0, frame, rect) : 0;
            ctx.globalAlpha = alpha;
            if (img) {
              // 도트 그림은 그대로 찍는다. 오른쪽 벽에 건 것은 왼쪽 벽용 그림을 뒤집는다.
              const flip = wall ? (wall === 'R') !== p.flipX : p.flipX;
              const at = pixelOrigin(room, img, p, px0, py0, frame.fx, frame.fy, flip);
              drawFlipped(ctx, img, at.left, at.top - lift, img.width / ART, flip, img.height / ART);
            } else {
              // 그림이 아직 없거나 못 불러온 가구. 자리는 보여줘야 옮길 수 있다.
              ctx.fillStyle = 'rgba(122,90,54,.35)';
              ctx.fillRect(px0, py0, pw, ph);
            }
            ctx.globalAlpha = 1;
          },
        });
      }

      // 아이 — 발 위치가 기준점이다
      for (const b of showActors ? babies : []) {
        const trip = carries.get(b);
        // 엄마 등에 업힌 아이는 엄마 그림에 들어 있다
        if (trip?.loaded) continue;
        const sprite = actorSprite(b);
        const { img, width, height, flip } = sprite;
        // 방 그림과 같은 도트 격자에 맞춘다(격자 원점 = 방 왼쪽 위)
        const left = onGrid(sprite.left, gridX);
        const top = onGrid(sprite.top, gridY);
        // 침대에서 자면 침대 앞 난간을 아기 위에 한 번 더 그려 몸이 침대 안에 들어가 보이게 한다
        const bed = b.inBed && b.spot ? all.find((p) => p.id === b.spot!.id) : null;
        // 의자·미끄럼틀 위에 있으면 그 아이템 바로 위에 그린다
        const seat = b.aboard && b.spot ? all.find((p) => p.id === b.spot!.id) : null;
        const bedSrc = bed ? imageOf(bed) : null;
        const bedFrame = bed ? frameOf(bed) : null;
        const bedImg = bedSrc && bedFrame ? getPixelSprite(bedSrc) : null;
        dynamics.push({
          // 엄마가 업고 내리는 동안 들린 아이는 엄마 등 뒤에 그린다
          depth: trip && b.held ? trip.y - 0.5 : actorDepth(b),
          rect: { x0: left, y0: top, x1: left + width, y1: top + height },
          // 자는 아기는 그 침대, 올라탄 아기는 그 의자·미끄럼틀 바로 위에 그린다
          after: bed ? bed.id : seat ? seat.id : undefined,
          draw: () => {
            drawFlipped(ctx, img, left, top, width, flip, height);
            if (!bed || !bedImg || !bedFrame) return;
            const bx = L.offsetX + bed.tileX * TILE;
            const by = bed.tileY * TILE + bedFrame.ph - bedFrame.dh;
            // 발자국 앞 두 변(난간)을 난간 높이만큼 세운 면만 아기 위에 다시 그린다
            const fx = bx + bedFrame.fx;
            const fy = by + bedFrame.fy;
            const { toLeft, toRight } = bedFrame;
            const rail = railHeight(bedImg, (bedFrame.fy - (toLeft + toRight) / 2) * ART) / ART;
            ctx.save();
            ctx.beginPath();
            ctx.moveTo(fx - toLeft, fy - toLeft / 2 + 1);
            ctx.lineTo(fx, fy + 1);
            ctx.lineTo(fx + toRight, fy - toRight / 2 + 1);
            ctx.lineTo(fx + toRight, fy - toRight / 2 - rail);
            ctx.lineTo(fx, fy - rail);
            ctx.lineTo(fx - toLeft, fy - toLeft / 2 - rail);
            ctx.closePath();
            ctx.clip();
            const at = pixelOrigin(room, bedImg, bed, bx, by, bedFrame.fx, bedFrame.fy, bed.flipX);
            // 살 사이 틈을 비운 그림이라 살 사이로 아기가 보인다
            drawFlipped(ctx, railOverlay(bedImg), at.left, at.top, bedImg.width / ART, bed.flipX, bedImg.height / ART);
            ctx.restore();
          },
        });
      }

      // 엄마 — 발 위치가 기준점이다. 업은 아이는 엄마 그림에 함께 그린다.
      for (const m of showActors ? carries.values() : []) {
        const pose = tripPose(m);
        const img = momImage({
          facing: pose.facing,
          step: pose.step,
          squat: Math.round(pose.squat * 8) / 8,
          baby: pose.loaded ? (m.actor.gender as Gender) : null,
          blink: now % 3200 < 140,
        });
        // 그림 왼쪽 위를 도트 격자(1/RES)에 맞춘다 — 방·가구·아기 도트와 같은 격자
        const left = onGrid(m.x - MOM_CX, gridX);
        const top = onGrid(m.y - MOM_G, gridY);
        dynamics.push({
          depth: m.y,
          rect: { x0: left, y0: top, x1: left + MOM_W, y1: top + MOM_H },
          draw: () => {
            // 바닥 가장자리에서 나타나고 사라질 때는 흐리게
            ctx.globalAlpha = pose.alpha;
            drawFlipped(ctx, img, left, top, img.width / RES, pose.flip, img.height / RES);
            ctx.globalAlpha = 1;
          },
        });
      }

      // 움직이는 것마다 끼워 넣을 자리 — 겹친 뒤쪽 가구는 모두 지난 뒤, 자기를 가리는 가구보다는 앞.
      // 앞쪽 가구가 뒤쪽 가구보다 먼저 놓였으면(뒤 소파·앞 빈백) 앞쪽 가구를 아이 다음으로 미뤄 그린다.
      // 그래야 아이가 뒤 소파에 가려지지 않고, 앞 빈백만 아이를 덮어 흐려진다.
      const insertAt = new Map<number, typeof dynamics>();
      const deferTo = new Map<number, number>();
      for (const d of dynamics) {
        let k = furniture.length;
        if (d.after) {
          const i = furniture.findIndex((f) => f.id === d.after);
          if (i >= 0) k = i + 1;
        } else {
          const first = furniture.findIndex((f) => f.base > d.depth && overlap(f.rect, d.rect));
          if (first >= 0) {
            let lastBehind = -1;
            furniture.forEach((f, i) => {
              if (f.base <= d.depth && overlap(f.rect, d.rect)) lastBehind = i;
            });
            k = Math.max(first, lastBehind + 1);
            furniture.forEach((f, i) => {
              if (i < k && f.base > d.depth && overlap(f.rect, d.rect)) deferTo.set(i, Math.max(deferTo.get(i) ?? 0, k));
            });
          }
        }
        insertAt.set(k, [...(insertAt.get(k) ?? []), d]);
      }
      const deferred = new Map<number, typeof furniture>();
      for (const [i, k] of deferTo) deferred.set(k, [...(deferred.get(k) ?? []), furniture[i]]);
      for (let i = 0; i <= furniture.length; i++) {
        const group = insertAt.get(i);
        if (group) for (const d of group.sort((a, b) => a.depth - b.depth)) d.draw();
        // 아이를 가려야 하는데 먼저 놓였던 앞쪽 가구 — 앞뒤 순서(아랫변)대로
        const late = deferred.get(i);
        if (late) for (const f of late.sort((a, b) => a.base - b.base)) f.draw();
        if (i < furniture.length && !deferTo.has(i)) furniture[i].draw();
      }

      // 하트 — 쓰다듬으면 머리 위로 떠오른다. 방·아기와 같은 도트 크기로 찍는다(도트 하나 = 1/ART 방 픽셀).
      const dotSize = 1 / ART;
      for (let i = hearts.length - 1; i >= 0; i--) {
        const age = (now - hearts[i].at) / 1000;
        if (age > 1.1 || !showActors) {
          hearts.splice(i, 1);
          continue;
        }
        const hx = onGrid(hearts[i].x - (HEART_DOTS[0].length / 2) * dotSize, gridX);
        const hy = onGrid(hearts[i].y - HEAD_TOP - 4 - age * 22, gridY);
        ctx.globalAlpha = Math.max(0, 1 - age);
        HEART_DOTS.forEach((row, y) => {
          for (let x = 0; x < row.length; x++) {
            if (row[x] === '.') continue;
            ctx.fillStyle = row[x] === 'w' ? '#FFD3DD' : row[x] === 'o' ? '#C9546E' : '#FF7E96';
            ctx.fillRect(hx + x * dotSize, hy + y * dotSize, dotSize, dotSize);
          }
        });
        ctx.globalAlpha = 1;
      }

      if (live) {
        ctx.restore();
        if (live.behind) drawEdited();
      }
    };

    schedule();
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      canvas.removeEventListener('pointerdown', onTouchStart);
      canvas.removeEventListener('pointerup', onTouchEnd);
      canvas.removeEventListener('pointercancel', onTouchEnd);
      // 옮기던 중에 방이 다시 만들어지면(화면 크기·아이 목록이 바뀌면) 그 자리에 내려놓는다
      for (const c of carries.values()) if (c.actor.held) dropActor(c.actor, performance.now(), world);
    };
  }, [size, kidsKey]);

  /* ---------------- 입력 ---------------- */

  /** 화면 좌표(CSS) → 세계 좌표(방 픽셀). 카메라 위치와 확대 단계를 거꾸로 푼다. */
  const toNative = (e: { clientX: number; clientY: number }) => {
    const v = viewRef.current!;
    const r = hostRef.current!.getBoundingClientRect();
    const s = scaleOf(v.n, size!.dpr);
    return { nx: v.x + (e.clientX - r.left) / s, ny: v.y + (e.clientY - r.top) / s };
  };

  /**
   * 화면을 누른 손가락들. 두 손가락이면 집기(확대·축소), 빈 곳을 한 손가락으로 끌면 화면 옮기기.
   * 하보처럼 확대 단계는 몇 개로 나뉘어 있고(도트가 늘 또렷하게), 손가락을 벌리거나 모은 만큼 한 단계씩 넘어간다.
   */
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{ dist: number } | null>(null);
  /** 빈 곳을 누른 손가락 — 끌면 화면을 옮기고, 그냥 떼면 tap(쓰다듬기)을 한다 */
  const panRef = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean; tap: (() => void) | null } | null>(
    null,
  );

  /** 확대 단계를 한 칸 올리거나(+1) 내린다(−1). 화면의 (px, py) 지점(CSS, 호스트 기준)이 제자리에 남게. */
  const zoomStep = (dir: 1 | -1, px: number, py: number) => {
    const v = viewRef.current;
    if (!v || !size) return;
    const box = sceneBox(size.offsetX, cellSceneRef.current);
    const levels = zoomLevels(size, box, true);
    const i = levels.findIndex((n) => Math.abs(n - v.n) < 1e-6);
    const n = levels[Math.min(levels.length - 1, Math.max(0, (i < 0 ? 0 : i) + dir))];
    if (n === v.n) return;
    const s0 = scaleOf(v.n, size.dpr);
    const s1 = scaleOf(n, size.dpr);
    const wx = v.x + px / s0;
    const wy = v.y + py / s0;
    setView(clampView({ n, x: wx - px / s1, y: wy - py / s1 }, size, box, editingRef.current));
  };

  // 마우스 휠·트랙패드 집기로도 확대·축소한다. React 의 onWheel 은 기본 동작(페이지 확대)을 못 막아 직접 단다.
  useEffect(() => {
    const host = hostRef.current;
    if (!host || !size) return;
    let acc = 0;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      acc += e.deltaY;
      // 트랙패드 집기(ctrlKey)는 한 번에 조금씩 와서 문턱을 낮춘다
      const step = e.ctrlKey ? 24 : 80;
      if (Math.abs(acc) < step) return;
      const r = host.getBoundingClientRect();
      zoomStep(acc < 0 ? 1 : -1, e.clientX - r.left, e.clientY - r.top);
      acc = 0;
    };
    host.addEventListener('wheel', onWheel, { passive: false });
    return () => host.removeEventListener('wheel', onWheel);
    // zoomStep 은 size·viewRef 만 읽는다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size]);

  /** 빈 곳을 누르면 화면 옮기기를 준비한다(끌면 옮기고, 그냥 떼면 tap) */
  const startPan = (e: React.PointerEvent<HTMLCanvasElement>, tap: (() => void) | null) => {
    const v = viewRef.current!;
    e.currentTarget.setPointerCapture(e.pointerId);
    panRef.current = { x: e.clientX, y: e.clientY, vx: v.x, vy: v.y, moved: false, tap };
  };

  /** 두 번째 손가락이 닿았다 — 하던 일(가구 옮기기·아기 들기·화면 옮기기)을 멈추고 집기로 넘어간다 */
  const startPinch = () => {
    const [a, b] = [...pointersRef.current.values()];
    endHold(false);
    clearLongPress();
    dragIdRef.current = null;
    panRef.current = null;
    pinchRef.current = { dist: Math.hypot(a.x - b.x, a.y - b.y) };
  };

  const movePinch = () => {
    const pinch = pinchRef.current;
    const host = hostRef.current;
    if (!pinch || !host) return;
    const [a, b] = [...pointersRef.current.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    const ratio = dist / Math.max(1, pinch.dist);
    if (ratio < PINCH_STEP && ratio > 1 / PINCH_STEP) return;
    const r = host.getBoundingClientRect();
    zoomStep(ratio > 1 ? 1 : -1, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
    pinch.dist = dist;
  };

  /**
   * 그 지점에 놓인 가구. 화면에 그려진 그림 자리로 찾는다(칸 수로 잡은 틀은 도트 그림과 크기·자리가 달라 엇나간다).
   * 쿼터뷰는 앞(아래)에 있는 가구가 위에 그려지므로 앞에 있는 것부터 본다. 러그는 언제나 맨 아래다.
   * 먼저 칠해진 픽셀(손가락 굵기만큼 여유)을 누른 가구를, 없으면 그림 틀 안을 누른 가구를 고른다.
   */
  const pickPlacement = (L: Layout, nx: number, ny: number) => {
    const list = placementsRef.current
      .map((p) => ({ p, r: drawnRect(p, L.offsetX) }))
      .sort((a, b) => b.r.base - a.r.base);
    for (const { p, r } of list) if (opaqueNear(r, nx, ny, PICK_SLOP)) return p;
    for (const { p, r } of list) if (nx >= r.x0 && nx <= r.x1 && ny >= r.y0 && ny <= r.y1) return p;
    return null;
  };

  /** 그 지점의 다른 방·빈 자리를 누르면 할 일. 지금 보는 방 안이면 없다. */
  const cellTapAt = (L: Layout, nx: number, ny: number): (() => void) | null => {
    const room = isoRoom(L.offsetX);
    if (hitsRoom(room, nx, ny, true)) return null;
    const { others, slots } = cellSceneRef.current;
    if (onAddCell) {
      for (const c of slots) if (hitsRoom(placedRoom(room, c.dx, c.dy, c.lift), nx, ny, true)) return () => onAddCell(c.cell);
    }
    if (onSelectCell) {
      // 아이들이 있는 메인 방(따로 그린다)
      const live = cellSceneRef.current.live;
      if (live && hitsRoom(placedRoom(room, live.dx, live.dy, live.lift), nx, ny, true)) return () => onSelectCell(live.cell);
      // 앞(화면 아래)에 그려진 방부터
      for (const o of [...others].reverse()) {
        if (hitsRoom(placedRoom(room, o.dx, o.dy, o.lift), nx, ny, true)) return () => onSelectCell(o.cell);
      }
    }
    return null;
  };

  const clearLongPress = () => {
    if (longPressRef.current) clearTimeout(longPressRef.current);
    longPressRef.current = null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const L = layoutRef.current;
    if (!L || !viewRef.current) return;
    // 떼는 신호를 못 받고 남은 손가락을 지운다 — 남아 있으면 한 손가락으로 쓸어도 집기(확대·축소)로 잡히고 화면이 안 옮겨진다.
    // 닿아 있는 손가락은 모두 캔버스가 잡고 있으니(setPointerCapture), 캔버스가 놓친 손가락은 이미 뗀 것이다.
    const canvas = e.currentTarget;
    for (const id of pointersRef.current.keys()) if (!canvas.hasPointerCapture(id)) pointersRef.current.delete(id);
    if (e.isPrimary) pointersRef.current.clear();
    if (pointersRef.current.size < 2) pinchRef.current = null;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size === 2) {
      e.currentTarget.setPointerCapture(e.pointerId);
      startPinch();
      return;
    }
    if (pointersRef.current.size > 2 || pinchRef.current) return;
    const { nx, ny } = toNative(e);

    // 가구를 집는 건 꾸미기 모드에서만. 홈에서 끌리면 실수로 방이 바뀐다.
    const target = editing ? pickPlacement(L, nx, ny) : null;
    if (target) {
      e.currentTarget.setPointerCapture(e.pointerId);
      dragIdRef.current = target.id;
      setSelectedId(target.id);
      movedRef.current = false;
      dragStartRef.current = { x: e.clientX, y: e.clientY };
      // 집은 지점과 가구 왼쪽 위의 차이를 기억해야 손가락으로 순간이동하지 않는다
      dragOffsetRef.current = {
        tx: (nx - (L.offsetX + target.tileX * TILE)) / TILE,
        ty: (ny - target.tileY * TILE) / TILE,
      };
      clearLongPress();
      longPressRef.current = setTimeout(() => {
        if (movedRef.current) return;
        dragIdRef.current = null;
        onLongPressPlacement(target);
      }, 600);
      return;
    }

    // 지금 보는 방 밖 — 다른 방을 누르면 그 방으로 옮기고, 빈 자리(+)를 누르면 방을 붙인다(떼는 순간에)
    const cellTap = cellTapAt(L, nx, ny);
    if (editing) {
      // 빈 곳을 누르면 선택을 푼다. 끌면 화면을 옮긴다.
      setSelectedId(null);
      startPan(e, cellTap);
      return;
    }
    if (cellTap) {
      startPan(e, cellTap);
      return;
    }
    // 아기를 누르면 꾹 누를 때 들어 올린다. 짧게 떼면 쓰다듬기(떼는 순간에).
    const baby = babyRef.current?.at(nx, ny);
    if (baby) {
      e.currentTarget.setPointerCapture(e.pointerId);
      const hold = {
        actor: baby,
        x: nx,
        y: ny,
        cx: e.clientX,
        cy: e.clientY,
        picked: false,
        timer: null as ReturnType<typeof setTimeout> | null,
      };
      hold.timer = setTimeout(() => {
        hold.timer = null;
        hold.picked = true;
        babyRef.current?.pickUp(baby, hold.x, hold.y);
      }, PICK_UP_MS);
      holdRef.current = hold;
      return;
    }
    // 빈 곳 — 끌면 화면을 옮기고, 그냥 떼면 쓰다듬는다
    startPan(e, () => {
      petRef.current(nx, ny);
      onPet();
    });
  };

  /** 아기 들기를 끝낸다. 들어 올렸으면 내려놓고, 아직이면(짧게 눌렀으면) tap 이 true 일 때 쓰다듬는다. */
  const endHold = (tap: boolean) => {
    const hold = holdRef.current;
    if (!hold) return false;
    holdRef.current = null;
    if (hold.timer) clearTimeout(hold.timer);
    if (hold.picked) babyRef.current?.drop(hold.actor);
    else if (tap) {
      petRef.current(hold.x, hold.y);
      onPet();
    }
    return true;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (pointersRef.current.has(e.pointerId)) pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinchRef.current) {
      if (pointersRef.current.size >= 2) movePinch();
      return;
    }
    const pan = panRef.current;
    if (pan && size && viewRef.current) {
      const dx = e.clientX - pan.x;
      const dy = e.clientY - pan.y;
      if (!pan.moved && Math.hypot(dx, dy) < 6) return;
      pan.moved = true;
      const v = viewRef.current;
      const s = scaleOf(v.n, size.dpr);
      const next = clampView(
        { n: v.n, x: pan.vx - dx / s, y: pan.vy - dy / s },
        size,
        sceneBox(size.offsetX, cellSceneRef.current),
        editingRef.current,
      );
      if (next.x !== v.x || next.y !== v.y) setView(next);
      return;
    }
    const hold = holdRef.current;
    if (hold && layoutRef.current) {
      const { nx, ny } = toNative(e);
      if (hold.picked) babyRef.current?.move(hold.actor, nx, ny);
      // 들기 전에 손가락이 움직이면 들기를 그만두고(쓰다듬지도 않는다) 화면 옮기기로 넘어간다.
      // 확대하면 아기가 화면을 크게 차지해서, 이게 없으면 아기 위에서 끈 손가락으로는 방이 안 움직인다.
      else if (Math.hypot(e.clientX - hold.cx, e.clientY - hold.cy) > 6) {
        endHold(false);
        const v = viewRef.current;
        if (v) panRef.current = { x: hold.cx, y: hold.cy, vx: v.x, vy: v.y, moved: false, tap: null };
      }
      return;
    }
    const L = layoutRef.current;
    const id = dragIdRef.current;
    if (!L || !id) return;
    // 격자 한 칸을 넘기 전이라도 손가락이 움직였으면 옮기는 중이다 — 천천히 끌다가 지우기 창이 뜨지 않게
    if (!movedRef.current && Math.hypot(e.clientX - dragStartRef.current.x, e.clientY - dragStartRef.current.y) > 6) {
      movedRef.current = true;
      clearLongPress();
    }
    const { nx, ny } = toNative(e);
    const target = placementsRef.current.find((p) => p.id === id);
    if (!target) return;

    // 쿼터뷰 격자에 붙인다 — 바닥 가구는 앞 꼭짓점을 바닥 격자 점에, 벽에 거는 것은 벽 칸에.
    // 손가락이 가리키는 틀 왼쪽 위에서 가장 가까운 격자 자리로 옮긴다.
    const at = snapPlacement(
      target,
      L.offsetX,
      (nx - L.offsetX) / TILE - dragOffsetRef.current.tx,
      ny / TILE - dragOffsetRef.current.ty,
    );
    if (at.tileX === target.tileX && at.tileY === target.tileY) return;
    movedRef.current = true;
    clearLongPress();
    // 겹침은 막지 않는다. 포개 놓을지는 꾸미는 사람이 정한다.
    onMovePlacement(id, at.tileX, at.tileY);
  };

  /** 손가락을 뗐다 — 집기는 손가락이 하나라도 남으면 끝낸다(남은 손가락으로 화면이 튀지 않게) */
  const releasePointer = (e: React.PointerEvent<HTMLCanvasElement>, tap: boolean) => {
    pointersRef.current.delete(e.pointerId);
    if (pinchRef.current) {
      if (pointersRef.current.size === 0) pinchRef.current = null;
      return true;
    }
    const pan = panRef.current;
    if (!pan) return false;
    panRef.current = null;
    if (tap && !pan.moved) pan.tap?.();
    return true;
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (releasePointer(e, true)) return;
    if (endHold(true)) return;
    clearLongPress();
    // 탭은 고르기만 한다(누를 때 이미 골랐다). 방향은 고른 가구 위의 돌리기 버튼으로 바꾼다.
    dragIdRef.current = null;
  };

  /** 캔버스가 손가락을 놓쳤다(떼는 신호 없이 끝난 터치) — 기록에서 지워 다음 터치가 집기로 잡히지 않게 */
  const handleLostCapture = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!pointersRef.current.delete(e.pointerId)) return;
    if (pinchRef.current && pointersRef.current.size === 0) pinchRef.current = null;
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (releasePointer(e, false)) return;
    if (endHold(false)) return;
    clearLongPress();
    dragIdRef.current = null;
  };

  // 고른 가구 — 돌리기 버튼을 그 위에 띄운다. 화면 밖으로 나간 배치는 그려지는 자리(안으로 당긴 값)를 쓴다.
  const found = editing && selectedId ? placements.find((p) => p.id === selectedId) : null;
  const selected = found ? fitToRoom(found, offsetX) : null;
  // 선택 창은 화면에 그려진 그림에 맞춘다
  const selectedRect = selected ? drawnRect(selected, offsetX) : null;

  return (
    <div ref={hostRef} className="absolute inset-0 overflow-hidden">
      {/* 방 무대 — 캔버스 크기(방 픽셀 × 배율)를 그대로 쓴다. 화면보다 조금 넓으면 양옆이 잘린다.
          기본 벽지·바닥도 캔버스에 찍으므로 그림을 따로 받을 일이 없다(첫 화면부터 바로 그려진다). */}
      {size && view && (
        <>
          <canvas
            ref={canvasRef}
            width={Math.round(size.viewW * size.dpr)}
            height={Math.round(size.viewH * size.dpr)}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
            onLostPointerCapture={handleLostCapture}
            aria-label={`${kids.map((k) => k.name).join(', ')}의 방`}
            className="absolute inset-0 w-full h-full"
            // 이게 없으면 브라우저가 보간해서 픽셀 아트가 뭉개진다. 집기·끌기는 방이 직접 받는다(페이지가 확대·스크롤되지 않게).
            // 캔버스를 따로 레이어로 뗀다 — iOS Safari 는 캔버스가 바뀔 때마다 위에 얹힌 버튼·카드까지 같은 레이어로 다시 칠해 폰이 뜨거워졌다.
            style={{
              imageRendering: 'pixelated',
              touchAction: 'none',
              willChange: 'transform',
              transform: 'translateZ(0)',
              display: covered ? 'none' : undefined,
            }}
          />
          {selected && (
            <TransformControls
              left={toCss(view, size, selectedRect!.x0, 'x')}
              right={toCss(view, size, selectedRect!.x1, 'x')}
              // 고른 가구는 띄워 그린다 — 버튼도 띄운 높이만큼 올린다
              top={toCss(view, size, selectedRect!.y0 - (isWallItem(selected) ? 0 : PICK_LIFT), 'y')}
              bottom={toCss(view, size, selectedRect!.y1, 'y')}
              // 상단 카드·상태바에 가리는 높이면 뒤집기 버튼을 가구 아래에 띄운다
              below={toCss(view, size, selectedRect!.y0, 'y') < size.safeTop + 120}
              onFlip={() => onFlipPlacement(selected.id)}
              onRemove={() => onRemovePlacement(selected.id)}
            />
          )}
        </>
      )}
    </div>
  );
}

/**
 * 배치 한 개가 화면에서 차지하는 틀(방 픽셀). 칸 좌표(tileX·tileY)는 이 틀의 왼쪽 위다.
 *   pw·ph(=dh)  도트 그림 그대로의 크기(그림 픽셀 ÷ ART). 그림을 아직 못 받았으면 어드민 칸 수로 틀만 잡아 둔다.
 *   fx·fy  틀 왼쪽 위에서 기준점까지(바닥 가구는 발자국 앞 꼭짓점)
 *   toLeft·toRight  앞 꼭짓점에서 발자국 왼쪽·오른쪽 꼭짓점까지 가로 거리
 * 좌우 반전하면 기준점과 발자국 가로·세로가 뒤바뀐다. 벽에 건 것은 걸린 벽에 따라 또 뒤집히는데,
 * 그건 붙일 때(snapPlacement)와 그릴 때 벽을 보고 정한다.
 */
function frameOf(p: Placement) {
  const src = imageOf(p);
  const img = src ? getPixelSprite(src) : null;
  const pw = img ? img.width / ART : wOf(p) * TILE;
  const ph = img ? img.height / ART : hOf(p) * TILE;
  const fw = (p.footW ?? 1) * ISO_HW;
  const fd = (p.footD ?? 1) * ISO_HW;
  const ax = (p.anchorX ?? 0) / ART;
  return {
    pw,
    ph,
    dh: ph,
    fx: p.flipX ? pw - ax : ax,
    fy: (p.anchorY ?? 0) / ART,
    toLeft: p.flipX ? fd : fw,
    toRight: p.flipX ? fw : fd,
  };
}

/**
 * 틀 왼쪽 위를 (tileX, tileY) 근처에 두고 싶을 때, 격자에 붙인 칸 좌표.
 * 바닥 가구는 앞 꼭짓점을 바닥 격자 점에(snapFloor), 벽에 거는 것은 기준점을 벽 어디든(snapWallSprite) 붙인다.
 * 칸 좌표는 1px(1/16칸) 단위로 반올림한다 — 서버가 1px 단위만 받는다. 쿼터뷰 칸(가로 20px)이 반 칸(8px)과 맞지 않고,
 * 앞 꼭짓점 위치(그림 윤곽 비율)도 소수라 반올림하지 않으면 저장이 거절된다. 반 픽셀 차이는 눈에 띄지 않는다.
 */
function snapPlacement(p: Placement, offsetX: number, tileX: number, tileY: number) {
  const room = isoRoom(offsetX);
  const f = frameOf(p);
  const x0 = offsetX + tileX * TILE;
  const y0 = tileY * TILE;
  const px = (v: number) => Math.round(v * TILE) / TILE;
  if (isWallItem(p)) {
    // 놓을 벽을 먼저 정한다 — 오른쪽 벽이면 그림이 뒤집혀 기준점도 반대쪽이다
    const side = wallOf(p, x0, room.cx);
    const flip = (side === 'R') !== p.flipX;
    const ax = (p.anchorX ?? 0) / ART;
    const fx = flip ? f.pw - ax : ax;
    // 벽 전체가 놓을 자리 — 그림의 칠해진 끝이 벽 끝·천장선·바닥선에 닿을 때까지
    const a = snapWallSprite(room, x0 + fx, y0 + f.fy, side, wallExtent(p, flip, f.pw));
    return { tileX: px((a.x - fx - offsetX) / TILE), tileY: px((a.y - f.fy) / TILE) };
  }
  const a = snapFloor(room, x0 + f.fx, y0 + f.fy, f.toLeft, f.toRight);
  return { tileX: px((a.x - f.fx - offsetX) / TILE), tileY: px((a.y - f.fy) / TILE) };
}

/**
 * 벽 그림의 기준점에서 칠해진 끝까지 거리(방 픽셀) — 화면 가로 왼쪽·오른쪽, 그리고 기준점 열에서 위로.
 * 그림 틀(투명 여백 포함)로 재면 벽 끝까지 붙지 못한다. 그림마다 한 번만 훑는다.
 */
const opaqueBox = new WeakMap<HTMLCanvasElement, { left: number; right: number; colTop: (x: number) => number }>();
function wallExtent(p: Placement, flip: boolean, pw: number) {
  const src = imageOf(p);
  const img = src ? getPixelSprite(src) : null;
  const anchorX = p.anchorX ?? 0;
  const anchorY = p.anchorY ?? 0;
  if (!img) return { left: pw / 2, right: pw / 2, up: anchorY / ART };
  let box = opaqueBox.get(img);
  if (!box) {
    const { width: w, height: h } = img;
    let data: Uint8ClampedArray | null = null;
    try {
      data = img.getContext('2d')!.getImageData(0, 0, w, h).data;
    } catch {
      data = null;
    }
    const solid = (x: number, y: number) => !data || data[(y * w + x) * 4 + 3] >= 128;
    let left = w;
    let right = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (solid(x, y)) {
      left = Math.min(left, x);
      right = Math.max(right, x);
    }
    const colTop = (x: number) => {
      for (let y = 0; y < h; y++) if (solid(x, y)) return y;
      return 0;
    };
    box = { left: Math.max(0, left), right: Math.max(left, right) + 1, colTop };
    opaqueBox.set(img, box);
  }
  const w = img.width;
  // 뒤집혀 그려지면 왼쪽·오른쪽이 바뀐다
  const l = (anchorX - box.left) / ART;
  const r = (box.right - anchorX) / ART;
  const up = (anchorY - box.colTop(Math.min(w - 1, Math.max(0, anchorX)))) / ART;
  return flip ? { left: r, right: l, up } : { left: l, right: r, up };
}

/**
 * 벽에 건 아이템이 어느 벽에 걸렸는가 — 그림 틀 가운데가 방 모서리보다 왼쪽이면 왼쪽 벽.
 * x0 은 틀 왼쪽 끝, cx 는 방 모서리 x(둘 다 방 픽셀).
 */
function wallOf(p: Placement, x0: number, cx: number): 'L' | 'R' {
  return x0 + (wOf(p) * TILE) / 2 < cx ? 'L' : 'R';
}

/* ------------------------------------------------------------------ 카메라 */

/** 카메라 — n 확대 단계(그림 픽셀 하나 = 기기 픽셀 n 개), x·y 화면 왼쪽 위에 오는 세계 좌표(방 픽셀) */
type View = { n: number; x: number; y: number };
type ViewSize = { offsetX: number; viewW: number; viewH: number; dpr: number; safeTop: number; safeBottom: number };

/** 손가락을 이만큼 벌리거나(×) 모으면(÷) 한 단계 넘어간다 */
const PINCH_STEP = 1.25;
/** 화면 위 카드·보석 줄과 아래 탭바·광고가 덮는 높이(CSS). 방은 그 사이 가운데에 보이고, 끌어도 그 안까지만 간다. */
const TOP_UI = 150;
const BOTTOM_UI = 130;
/** 방 끝에서 더 끌 수 있는 여백(CSS) */
const PAN_PAD = 24;

/** 방 픽셀 하나의 CSS 크기 */
const scaleOf = (n: number, dpr: number) => (n * ART) / dpr;

/** 세계 좌표 → 화면 좌표(CSS, 호스트 기준) */
function toCss(v: View, size: ViewSize, w: number, axis: 'x' | 'y') {
  return (w - (axis === 'x' ? v.x : v.y)) * scaleOf(v.n, size.dpr);
}

type Box = { x0: number; x1: number; y0: number; y1: number };

/** 방이 차지하는 상자(벽 두께·바닥 판 포함, 방 픽셀) */
function boxOf(r: IsoRoom): Box {
  return { x0: r.left.x - 4, x1: r.right.x + 4, y0: r.back.y - WALL_H - 4, y1: r.front.y + 4 };
}

function roomBox(offsetX: number) {
  return boxOf(isoRoom(offsetX));
}

/** 지금 보는 방과 둘레 방·빈 자리까지 담는 상자 — 끌어서 둘레 방을 볼 수 있게 카메라를 여기까지 놓아준다 */
function sceneBox(offsetX: number, scene: CellScene): Box {
  const r = isoRoom(offsetX);
  const b = boxOf(r);
  // 메인 방(live)은 둘레 방 목록에서 빠져 있어 따로 넣는다
  for (const c of [...scene.others, ...scene.slots, ...(scene.live ? [scene.live] : [])]) {
    const o = boxOf(placedRoom(r, c.dx, c.dy, c.lift + SELECTED_LIFT));
    b.x0 = Math.min(b.x0, o.x0);
    b.x1 = Math.max(b.x1, o.x1);
    b.y0 = Math.min(b.y0, o.y0);
    b.y1 = Math.max(b.y1, o.y1);
  }
  return b;
}

/**
 * 떠 있는 방의 그림자 — 땅(r)에 바닥 마름모 모양으로 깐다. 가운데는 진하고 가장자리는 옅게 두 겹으로 칠해
 * 도트 화풍에서 흐린 그림자처럼 보이게 한다.
 */
function drawFloatShadow(ctx: CanvasRenderingContext2D, r: IsoRoom) {
  const cy = (r.back.y + r.front.y) / 2;
  const diamond = (k: number) => {
    ctx.beginPath();
    ctx.moveTo(r.cx, cy + (r.back.y - cy) * k);
    ctx.lineTo(r.cx + (r.right.x - r.cx) * k, cy);
    ctx.lineTo(r.cx, cy + (r.front.y - cy) * k);
    ctx.lineTo(r.cx + (r.left.x - r.cx) * k, cy);
    ctx.closePath();
    ctx.fill();
  };
  ctx.fillStyle = 'rgba(40, 52, 72, 0.14)';
  diamond(1.02);
  ctx.fillStyle = 'rgba(40, 52, 72, 0.16)';
  diamond(0.88);
  ctx.fillStyle = 'rgba(40, 52, 72, 0.12)';
  diamond(0.7);
}

/** 빈 자리 단추에 그리는 보석 그림(보석함·꾸미기와 같은 그림) */
const GEM_ICON = '/icons/gem.svg';

/** 방을 붙일 수 있는 빈 자리 — 방 윤곽(육각형) 점선과 가운데 [보석 값] */
function drawOpenCell(ctx: CanvasRenderingContext2D, r: IsoRoom, price: number) {
  const hex = roomHex(r);
  const cy = (hex[0].y + hex[3].y) / 2;
  ctx.save();
  ctx.beginPath();
  hex.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
  ctx.fillStyle = 'rgba(48, 120, 201, 0.10)';
  ctx.fill();
  ctx.setLineDash([6, 4]);
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(48, 120, 201, 0.7)';
  ctx.stroke();
  ctx.restore();

  // 값 — [보석그림 100]. 테두리 없이 빈 자리 가운데에 적는다(자리 전체를 누르면 된다).
  ctx.save();
  ctx.font = '16px Galmuri11Fig, Galmuri11, monospace';
  const label = String(price);
  const textW = Math.ceil(ctx.measureText(label).width);
  const gemW = 18;
  const gemH = 15;
  const gap = 4;
  const x0 = Math.round(r.cx - (gemW + gap + textW) / 2);
  const gem = getSprite(GEM_ICON);
  // 보석 그림 — 아직 못 받았으면 값만 보인다(다음 프레임에 그려진다)
  if (gem?.naturalWidth) {
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(gem, x0, Math.round(cy - gemH / 2), gemW, gemH);
  }
  ctx.fillStyle = '#3078C9';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x0 + gemW + gap, cy + 1);
  ctx.restore();
}
/**
 * 둘레 방의 가구 — 아이가 없어 가리기·흐리기 없이 놓은 순서대로(러그는 맨 아래) 찍는다.
 * 그리는 방법은 렌더 루프의 가구 그리기와 같다(틀 아랫변 맞춤, 도트 격자 맞춤, 오른쪽 벽은 뒤집기).
 */
function drawStillFurniture(
  ctx: CanvasRenderingContext2D,
  room: IsoRoom,
  offsetX: number,
  list: Placement[],
  phase: ReturnType<typeof phaseAtHour>,
  now: number,
  /** 고르거나 옮기는 가구 — 자리를 칠하고 그림을 띄운다 */
  pickedId: string | null = null,
) {
  const ordered = drawOrder(list);
  for (const p of ordered) {
    const frame = frameOf(p);
    const px0 = offsetX + p.tileX * TILE;
    const py0 = p.tileY * TILE + frame.ph - frame.dh;
    const src = imageOf(p);
    const isWindow = p.category === 'WINDOW' || p.dynamicSlot === 'WEATHER';
    const img = !src
      ? null
      : isWindow
        ? getPixelWindowSprite(src, { condition: 'clear', phase }, Math.floor(now / 150))
        : getPixelSprite(src);
    if (!img) continue;
    const wall = isWallItem(p) ? wallOf(p, px0, room.cx) : null;
    const picked = p.id === pickedId;
    const rect = { x0: px0, y0: py0, x1: px0 + frame.pw, y1: py0 + frame.dh };
    const lift = picked ? drawPickedBase(ctx, !!wall, px0, py0, frame, rect) : 0;
    const flip = wall ? (wall === 'R') !== p.flipX : p.flipX;
    const at = pixelOrigin(room, img, p, px0, py0, frame.fx, frame.fy, flip);
    drawFlipped(ctx, img, at.left, at.top - lift, img.width / ART, flip, img.height / ART);
  }
}
/**
 * 확대 단계 — 하보처럼 몇 단계로 나눈다. 단계마다 그림 픽셀 하나가 기기 픽셀 정수 개라 어느 단계든 도트가 또렷하다.
 * 첫 단계는 방 전체가 화면 폭에 들어가는 가장 큰 정수, 그 위로는 1씩 — 하보 기본(그림 1픽셀 = 화면 1포인트)의 2배까지 간다.
 * 기기 픽셀이 성긴 화면(데스크톱 1배)은 정수 1 도 넘쳐서 첫 단계만 소수로 줄여 보인다.
 */
function zoomLevels(size: ViewSize, scene?: Box, between = false) {
  const b = roomBox(size.offsetX);
  // 태블릿 가로처럼 화면이 납작하면 폭보다 높이(위 카드·아래 탭바 사이)가 먼저 모자란다
  const roomH = size.viewH - size.safeTop - TOP_UI - Math.max(BOTTOM_UI, size.safeBottom + 80);
  const fit = Math.min(
    (size.viewW * size.dpr) / ((b.x1 - b.x0) * ART),
    (Math.max(roomH, 1) * size.dpr) / ((b.y1 - b.y0) * ART),
  );
  const base = Math.floor(fit);
  // 가장 크게는 하보 기본의 2배까지 — 작은 가구도 손가락으로 집을 수 있게
  const top = Math.max(habboZoom(size) * 2, base * 4, 4);
  const levels = base < 1 ? [fit] : [];
  for (let n = Math.max(1, base); n <= top; n++) levels.push(n);
  // 둘레 방·빈 자리까지 한눈에 보는 단계 — 정수배가 아니라 도트가 조금 고르지 않지만 전체를 훑어보는 용도다
  if (scene) {
    // 양옆에 조금 여유를 둔다(방 끝이 화면 끝에 붙지 않게)
    const all = (size.viewW * size.dpr * 0.9) / ((scene.x1 - scene.x0) * ART);
    if (all < levels[0] * 0.9) levels.unshift(all);
  }
  if (!between) return levels;
  // 손으로 확대·축소할 때는 단계 사이 중간값도 거친다 — 정수배만 쓰면 한 번에 너무 크게 바뀐다.
  // 중간 단계는 그림 픽셀 하나가 기기 픽셀 정수 개가 아니라 도트 굵기가 조금 고르지 않다(첫 화면은 정수배 그대로).
  return levels.flatMap((n, i) => (i ? [(levels[i - 1] + n) / 2, n] : [n]));
}

/** 하보 기본 배율 — 그림 1픽셀이 화면 1포인트(CSS px). 아이폰(기기 픽셀 3배)이면 3. */
function habboZoom(size: ViewSize) {
  return Math.max(1, Math.round(size.dpr));
}

/**
 * 카메라를 방 안으로 당긴다. 방이 화면(위 카드·아래 탭바 사이)보다 작으면 그 가운데에 두고,
 * 크면 방 끝이 화면 끝(여백 PAN_PAD)까지만 오게 한다.
 * 꾸미기 중(reach)에는 가로로 방 끝이 화면 가운데까지 오게 끌 수 있다 — 오른쪽 분류 탭·왼쪽 보석에 가린 가장자리에도 가구를 놓게.
 */
function clampView(v: View, size: ViewSize, box: Box = roomBox(size.offsetX), reach = false): View {
  const s = scaleOf(v.n, size.dpr);
  const b = box;
  const top = size.safeTop + TOP_UI;
  const bottom = size.viewH - Math.max(BOTTOM_UI, size.safeBottom + 80);
  const axis = (pos: number, lo: number, hi: number, from: number, to: number) => {
    // 방(lo~hi)이 화면 구간(from~to, CSS) 안에 들어가면 가운데, 아니면 끝이 구간 끝을 넘지 않게
    if ((hi - lo) * s <= to - from) return (lo + hi) / 2 - (from + to) / 2 / s;
    const min = lo - (from + PAN_PAD) / s;
    const max = hi - (to - PAN_PAD) / s;
    return Math.min(Math.max(pos, min), max);
  };
  const reachX = (pos: number, lo: number, hi: number, w: number) =>
    Math.min(Math.max(pos, lo - w / 2 / s), hi - w / 2 / s);
  return {
    n: v.n,
    x: reach ? reachX(v.x, b.x0, b.x1, size.viewW) : axis(v.x, b.x0, b.x1, 0, size.viewW),
    y: axis(v.y, b.y0, b.y1, top, Math.max(top + 1, bottom)),
  };
}

/** 확대 단계 n 에서 지금 보는 방을 화면(위 카드·아래 탭바 사이) 가운데에 */
function centerView(n: number, size: ViewSize): View {
  const s = scaleOf(n, size.dpr);
  const r = isoRoom(size.offsetX);
  const top = size.safeTop + TOP_UI;
  const bottom = size.viewH - Math.max(BOTTOM_UI, size.safeBottom + 80);
  return clampView({ n, x: r.cx - size.viewW / 2 / s, y: (r.back.y + r.front.y) / 2 - (top + bottom) / 2 / s }, size);
}

/**
 * 첫 화면 — 하보처럼 도트를 크게(그림 1픽셀 = 화면 1포인트) 보여 주고 바닥 가운데를 화면 가운데에 둔다.
 * 방이 화면보다 커서 나머지는 끌어서 본다. 방 전체를 보려면 손가락을 모아 첫 단계로 줄인다.
 * 화면이 작아 그 배율이 너무 크면(방이 화면 폭의 2배를 넘으면) 한 단계 낮춘다.
 */
function homeView(size: ViewSize): View {
  const levels = zoomLevels(size);
  const b = roomBox(size.offsetX);
  const roomW = (b.x1 - b.x0) * ART;
  let n = levels[0];
  for (const l of levels) if (l <= habboZoom(size) && (roomW * l) / size.dpr <= size.viewW * 2) n = l;
  return centerView(n, size);
}

/** 쓰다듬을 때 떠오르는 하트(도트 그림) — # 바탕 · w 광택 · o 그늘 */
const HEART_DOTS = [
  '.##...##.',
  '#w##.####',
  '#w#######',
  '########o',
  '.######o.',
  '..####o..',
  '...##o...',
  '....#....',
];

/** 방 픽셀 좌표 v 를 원점 o 에서 1/ART 간격인 도트 격자에 맞춘다 */
const onGrid = (v: number, o: number) => o + Math.round((v - o) * ART) / ART;

/**
 * 도트 그림을 찍을 왼쪽 위(방 픽셀). 기준점을 방 그림 격자(ART)에 맞춰 반올림한다 —
 * 그래야 가구의 도트가 벽·바닥 무늬의 도트와 같은 격자에 놓여 반 도트씩 어긋나지 않는다.
 */
function pixelOrigin(
  room: ReturnType<typeof isoRoom>,
  img: HTMLCanvasElement,
  p: Placement,
  px0: number,
  py0: number,
  fx: number,
  fy: number,
  flip: boolean,
) {
  const ox = room.left.x;
  const oy = room.back.y - WALL_H;
  // 원점은 PixelScreen 의 gridX·gridY 와 같다
  const ax = Math.round((px0 + fx - ox) * ART);
  const ay = Math.round((py0 + fy - oy) * ART);
  const anchorX = flip ? img.width - p.anchorX! : p.anchorX!;
  return { left: ox + (ax - anchorX) / ART, top: oy + (ay - p.anchorY!) / ART };
}

/**
 * 아기 위에 다시 그릴 침대 앞 난간 — 살 사이 틈의 매트리스를 비운 침대 그림.
 * 살 침대는 살 사이 틈에 매트리스가 칠해져 있어 그대로 덮으면 아기가 통째로 가려진다.
 * 매트리스(밝고 색이 거의 없는 흰·회색 픽셀) 중 좌우 GAP 픽셀 안에 양쪽 모두 살(다른 색)이 있는 좁은 틈만 비운다.
 * 망사 벽·범퍼처럼 넓은 흰 면은 그대로 둬서 아기를 가린다. 그림마다 기억한다.
 */
const GAP = 6;
const railCache = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>();
function railOverlay(img: HTMLCanvasElement) {
  let out = railCache.get(img);
  if (out) return out;
  out = img;
  try {
    const { width: w, height: h } = img;
    const data = img.getContext('2d')!.getImageData(0, 0, w, h);
    const px = data.data;
    const bedding = new Uint8Array(w * h);
    const solid = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const [r, g, b, a] = [px[i * 4], px[i * 4 + 1], px[i * 4 + 2], px[i * 4 + 3]];
      if (!a) continue;
      if (Math.max(r, g, b) - Math.min(r, g, b) <= 14 && (r + g + b) / 3 >= 170) bedding[i] = 1;
      else solid[i] = 1;
    }
    const near = (row: number, from: number, step: 1 | -1) => {
      for (let d = 1; d <= GAP; d++) {
        const x = from + step * d;
        if (x < 0 || x >= w) return false;
        if (solid[row + x]) return true;
      }
      return false;
    };
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        if (bedding[row + x] && near(row, x, -1) && near(row, x, 1)) px[(row + x) * 4 + 3] = 0;
      }
    }
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    c.getContext('2d')!.putImageData(data, 0, 0);
    out = c;
  } catch {
    out = img;
  }
  railCache.set(img, out);
  return out;
}

/**
 * 도트 침대의 앞 난간 높이(그림 픽셀) — 발자국 뒤 꼭짓점(backY, 그림 픽셀)에서 그림 맨 위까지의 높이에서 기둥 머리를 뺀 만큼.
 * 그림을 한 번 훑어 맨 위 줄을 찾고 그림마다 기억한다.
 */
const topRows = new WeakMap<HTMLCanvasElement, number>();
function railHeight(img: HTMLCanvasElement, backY: number) {
  let top = topRows.get(img);
  if (top === undefined) {
    top = 0;
    try {
      const { width: w, height: h } = img;
      const data = img.getContext('2d')!.getImageData(0, 0, w, h).data;
      outer: for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (data[(y * w + x) * 4 + 3] > 0) {
            top = y;
            break outer;
          }
        }
      }
    } catch {
      top = 0;
    }
    topRows.set(img, top);
  }
  return Math.max(0, Math.round((backY - top) * 0.88));
}

/**
 * 도트 가구의 바닥 그림자 — 하보처럼 발자국 마름모를 옅게 깐다(그림을 재지 않는다).
 * (fx, fy) 는 발자국 앞 꼭짓점, toLeft·toRight 는 거기서 왼쪽·오른쪽 꼭짓점까지 가로 거리.
 */
/**
 * 가구를 그리는 순서 — 러그(밟고 지나가는 것) → 벽에 건 것 → 바닥 가구는 발자국 앞 꼭짓점이 뒤(화면 위)인 것부터.
 * 놓은 순서대로 그리면 나중에 뒤쪽에 놓은 가구가 앞쪽 가구 위에 그려진다. 앞뒤가 같으면 놓은 순서를 따른다.
 */
function drawOrder(list: Placement[]) {
  const group = (p: Placement) => (p.category === 'RUG' ? 0 : isWallItem(p) ? 1 : 2);
  // 발자국 앞 꼭짓점의 y — 렌더 루프의 base 와 같은 값(칸 좌표만 쓰므로 offsetX 와 무관)
  const depth = (p: Placement) => {
    const f = frameOf(p);
    return p.tileY * TILE + f.ph - f.dh + f.fy;
  };
  const sorted = list
    .map((p, i) => ({ p, i, g: group(p), d: group(p) === 2 ? depth(p) : 0 }))
    .sort((a, b) => a.g - b.g || a.d - b.d || a.i - b.i);
  const floor = sorted.filter((x) => x.g === 2);
  return [...sorted.filter((x) => x.g !== 2).map((x) => x.p), ...floorOrder(floor.map((x) => x.p))];
}

/**
 * 바닥 가구의 앞뒤. 앞 꼭짓점 y 하나로만 줄 세우면, 큰 침대 옆 칸에 붙인 의자처럼
 * 실제로는 앞에 있는 작은 가구가 앞 꼭짓점이 더 아래로 내려온 큰 가구 뒤로 숨는다.
 * 그래서 바닥 발자국을 쿼터뷰 두 축(오른쪽 위 a, 왼쪽 위 b)으로 펴서, 한 축에서라도 통째로
 * 더 뒤(값이 큰 쪽)에 있는 가구를 먼저 그린다. 발자국이 겹쳐 가릴 수 없는 쌍은 받은 순서(앞 꼭짓점 y)를 따른다.
 */
function floorOrder(list: Placement[]) {
  const boxes = list.map((p) => {
    const f = frameOf(p);
    // 앞 꼭짓점(칸 좌표만 쓰므로 offsetX 와 무관). 화면 (x, y) → a = (x - 2y) / 2, b = (-x - 2y) / 2
    const x = p.tileX * TILE + f.fx;
    const y = p.tileY * TILE + f.ph - f.dh + f.fy;
    const a = (x - 2 * y) / 2;
    const b = (-x - 2 * y) / 2;
    return { p, a0: a, a1: a + f.toRight, b0: b, b1: b + f.toLeft };
  });
  // 칸 좌표를 1px 단위로 반올림해 저장하고 앞 꼭짓점도 소수라, 맞닿은 가구가 1px 남짓 겹쳐 보인다.
  // 실제로 겹친 가구는 반 칸(8px) 단위로 겹치므로 2px 까지는 떨어진 것으로 본다.
  const EPS = 2;
  type Box = (typeof boxes)[number];
  const pastA = (s: Box, t: Box) => s.a0 >= t.a1 - EPS;
  const pastB = (s: Box, t: Box) => s.b0 >= t.b1 - EPS;
  // 서로 다른 축으로 엇갈려 떨어진 쌍(화면에서 좌우로 나란한 것)은 정하지 않는다 — 정하면 순환이 생긴다
  const behind = (s: Box, t: Box) => (pastA(s, t) && !pastB(t, s)) || (pastB(s, t) && !pastA(t, s));
  const out: Placement[] = [];
  const left = [...boxes];
  while (left.length) {
    // 아직 안 그린 것 중 자기보다 뒤에 있는 게 남지 않은 첫 가구. 순환(겹친 가구)이면 받은 순서대로 하나 뺀다.
    let k = left.findIndex((s) => !left.some((t) => t !== s && behind(t, s)));
    if (k < 0) k = 0;
    out.push(left[k].p);
    left.splice(k, 1);
  }
  return out;
}

/** 고른 가구를 바닥에서 띄우는 높이(방 픽셀). 벽에 건 것은 띄우지 않는다. */
const PICK_LIFT = 8;

/**
 * 고르거나 옮기는 가구의 자리 표시 — 띄운 그림 아래 바닥 발자국(마름모)을 파랗게 칠하고 테두리를 두른다.
 * 벽에 건 것은 그림이 걸린 자리를 칠한다. 그림을 얼마나 띄울지 돌려준다.
 */
function drawPickedBase(
  ctx: CanvasRenderingContext2D,
  onWall: boolean,
  px0: number,
  py0: number,
  frame: { fx: number; fy: number; toLeft: number; toRight: number },
  rect: { x0: number; y0: number; x1: number; y1: number },
) {
  ctx.save();
  ctx.fillStyle = 'rgba(48, 120, 201, 0.28)';
  ctx.strokeStyle = '#3078C9';
  ctx.lineWidth = 1;
  if (onWall) {
    ctx.fillRect(rect.x0, rect.y0, rect.x1 - rect.x0, rect.y1 - rect.y0);
    ctx.strokeRect(rect.x0 + 0.5, rect.y0 + 0.5, rect.x1 - rect.x0 - 1, rect.y1 - rect.y0 - 1);
    ctx.restore();
    return 0;
  }
  const fx = px0 + frame.fx;
  const fy = py0 + frame.fy;
  const { toLeft, toRight } = frame;
  ctx.beginPath();
  ctx.moveTo(fx, fy);
  ctx.lineTo(fx - toLeft, fy - toLeft / 2);
  ctx.lineTo(fx + toRight - toLeft, fy - (toLeft + toRight) / 2);
  ctx.lineTo(fx + toRight, fy - toRight / 2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
  return PICK_LIFT;
}

/** 격자에 안 맞는 배치를 가장 가까운 격자 자리에 붙인다. 저장값은 건드리지 않고 그릴 때만 쓴다. */
function fitToRoom(p: Placement, offsetX: number): Placement {
  const { tileX, tileY } = snapPlacement(p, offsetX, p.tileX, p.tileY);
  return tileX === p.tileX && tileY === p.tileY ? p : { ...p, tileX, tileY };
}

/** 가구를 집을 때 칠해진 픽셀에서 이만큼(방 픽셀) 떨어져 눌러도 그 가구로 본다 — 손가락은 도트보다 굵다 */
const PICK_SLOP = 4;

/**
 * 배치가 화면에 실제로 그려진 자리(방 픽셀)와 앞뒤 기준(base). 렌더 루프의 가구 그리기와 같은 계산이다.
 * 그림을 아직 못 받았으면 틀 자리를 쓴다.
 */
function drawnRect(p: Placement, offsetX: number) {
  const frame = frameOf(p);
  const px0 = offsetX + p.tileX * TILE;
  const py0 = p.tileY * TILE + frame.ph - frame.dh;
  const room = isoRoom(offsetX);
  const wall = isWallItem(p) ? wallOf(p, px0, room.cx) : null;
  const base = p.category === 'RUG' ? -Infinity : !wall ? py0 + frame.fy : p.tileY * TILE + frame.ph;
  const src = imageOf(p);
  const img = src ? getPixelSprite(src) : null;
  if (!img) return { x0: px0, y0: py0, x1: px0 + frame.pw, y1: py0 + frame.dh, base, img: null, flip: false };
  const flip = wall ? (wall === 'R') !== p.flipX : p.flipX;
  const at = pixelOrigin(room, img, p, px0, py0, frame.fx, frame.fy, flip);
  return { x0: at.left, y0: at.top, x1: at.left + img.width / ART, y1: at.top + img.height / ART, base, img, flip };
}

/** 그림의 불투명 여부(알파) — 그림마다 한 번만 읽는다 */
const alphaOf = new WeakMap<HTMLCanvasElement, Uint8ClampedArray>();

/** (nx, ny) 에서 slop 안에 그림의 칠해진 픽셀이 있는가 */
function opaqueNear(r: ReturnType<typeof drawnRect>, nx: number, ny: number, slop: number) {
  const img = r.img;
  if (!img || nx < r.x0 - slop || nx > r.x1 + slop || ny < r.y0 - slop || ny > r.y1 + slop) return false;
  let a = alphaOf.get(img);
  if (!a) {
    a = img.getContext('2d')!.getImageData(0, 0, img.width, img.height).data;
    alphaOf.set(img, a);
  }
  for (let dy = -slop; dy <= slop; dy += 2) {
    for (let dx = -slop; dx <= slop; dx += 2) {
      let x = Math.floor((nx + dx - r.x0) * ART);
      const y = Math.floor((ny + dy - r.y0) * ART);
      if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue;
      if (r.flip) x = img.width - 1 - x;
      if (a[(y * img.width + x) * 4 + 3] > 0) return true;
    }
  }
  return false;
}

const BOX = 'bg-[#FDFDFE] border border-[#121212] rounded-[4px]';

/**
 * 고른 가구의 선택 창 위쪽 가운데에 붙는 버튼 줄 — 뒤집기(좌우 반전)와 그 오른쪽의 치우기.
 * left·right·top·bottom 은 방 무대 안의 CSS 좌표(가구 선택 창의 네 변).
 */
function TransformControls({
  left,
  right,
  top,
  bottom,
  below,
  onFlip,
  onRemove,
}: {
  left: number;
  right: number;
  top: number;
  bottom: number;
  below: boolean;
  onFlip: () => void;
  onRemove: () => void;
}) {
  const button = `${BOX} size-[36px] flex items-center justify-center text-[18px] leading-none text-[#121212] active:translate-y-px`;
  return (
    <div
      className="absolute z-10 flex gap-[8px]"
      style={{
        left: (left + right) / 2,
        top: below ? bottom : top,
        transform: below ? 'translate(-50%, 8px)' : 'translate(-50%, calc(-100% - 8px))',
      }}
    >
      <button type="button" onClick={onFlip} aria-label="가구 좌우 뒤집기" className={button}>
        <span aria-hidden>⇄</span>
      </button>
      <button type="button" onClick={onRemove} aria-label="가구 치우기" className={button}>
        {/* pixelarticons:trash — 성장 기록의 휴지통과 같은 그림 */}
        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
          <path d="M18 22H6V20H18V22ZM9 6H15V4H17V6H22V8H20V20H18V8H6V20H4V8H2V6H7V4H9V6ZM15 4H9V2H15V4Z" />
        </svg>
      </button>
    </div>
  );
}

/** 좌우 반전이 필요하면 뒤집어서 그린다. h 를 주면 그 크기로 늘려 그린다. */
function drawFlipped(
  ctx: CanvasRenderingContext2D,
  img: CanvasImageSource,
  left: number,
  top: number,
  width: number,
  flip: boolean,
  height?: number,
) {
  const draw = (x: number, y: number) => (height ? ctx.drawImage(img, x, y, width, height) : ctx.drawImage(img, x, y));
  if (!flip) {
    draw(left, top);
    return;
  }
  ctx.save();
  ctx.translate(left + width, top);
  ctx.scale(-1, 1);
  draw(0, 0);
  ctx.restore();
}
