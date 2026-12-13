'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import BottomSheet from '@/components/BottomSheet';
import { calcChildAge } from '@/lib/childAge';
import { groupTwins } from '@/lib/twins';
import { useAuth } from '@/hooks/useAuth';
import { useSelectedChild } from '@/hooks/useChildren';
import { useLockAppScroll } from '@/hooks/useLockAppScroll';
import PixelScreen, { type RoomReaction } from './PixelScreen';
import DecorateSheet, { type RoomItem } from './DecorateSheet';
import { loadRoomItems, refreshRoomItems } from './roomItems';
import { TYPE_CONFIG, type GrowthType } from '../../growth-record/types';
import { buildDefaultRecordData } from '../../growth-record/recordDefaults';
import { reloadNativeWidget, reloadWidget } from '@/lib/widgetBridge';
import {
  realtimeHeaders,
  useGrowthRecordChanges,
  useRoomChanges,
  type RoomCell,
  type RoomChange,
} from '@/lib/realtime';
import RemoveSheet from './RemoveSheet';
import {
  facingOf,
  fromServerPlacement,
  imageOf,
  pixelFields,
  preloadSprites,
  type Placement,
  type ServerPlacement,
} from './placements';
import { TILE, WALL_SHIFT } from './tiles';
import { anchorToTile, isoRoom, isWallItem, snapFloor, snapWall, wallBaseY } from './isoRoom';
import RoomChrome, {
  ACTION_LABEL,
  DEFAULT_MENU,
  LEGACY_DEFAULT_MENUS,
  MENU_OPTIONS,
  MENU_SLOTS,
  type ActionId,
} from './RoomChrome';
import EditChrome from './EditChrome';
import { GemIcon } from './icons';
import ConfirmModal from './ConfirmModal';
import MenuSheet from './MenuSheet';
import type { CategoryTabId } from './scene';
import GemStore from './GemStore';
import MyPage from './MyPage';
import { formatElapsed, useLastRecords } from './useLastRecords';
import { useHistoryPanels } from './useHistoryPanels';
import { useWindowSky } from './useWindowSky';
import { track } from '@/lib/analytics';

type DemoChild = { id: string; name: string; gender: string; birthDate: string };

/**
 * 로그인/아이 등록 전에도 화면을 볼 수 있게 두는 미리보기용 아이.
 * 로그인 전에는 다섯 쌍둥이(quints), 로그인했지만 아이가 없으면 한 명(single)을 보여 준다.
 * 주소에 ?kids=single · twins · multi · quints 를 붙이면 그 구성으로 볼 수 있다.
 */
const DEMO_SETS: Record<string, DemoChild[]> = {
  single: [{ id: 'demo', name: '아기', gender: '', birthDate: demoBirthDate(14) }],
  twins: [
    { id: 'demo-a', name: '나하성', gender: 'male', birthDate: demoBirthDate(3) },
    { id: 'demo-b', name: '나하빈', gender: 'female', birthDate: demoBirthDate(3) },
  ],
  multi: [
    { id: 'demo-a', name: '나하빈', gender: 'female', birthDate: demoBirthDate(3) },
    { id: 'demo-b', name: '나하성', gender: 'male', birthDate: demoBirthDate(14) },
    { id: 'demo-c', name: '박우주', gender: 'male', birthDate: demoBirthDate(20) },
    { id: 'demo-d', name: '김선유', gender: 'female', birthDate: demoBirthDate(26) },
    { id: 'demo-e', name: '강나윤', gender: 'female', birthDate: demoBirthDate(32) },
  ],
  // 생일이 같아 한 묶음(쌍둥이 카드)으로 묶이고, 방에 다섯 명이 함께 나온다
  quints: [
    { id: 'demo-q1', name: '하늘', gender: 'female', birthDate: demoBirthDate(10) },
    { id: 'demo-q2', name: '바다', gender: 'male', birthDate: demoBirthDate(10) },
    { id: 'demo-q3', name: '구름', gender: 'male', birthDate: demoBirthDate(10) },
    { id: 'demo-q4', name: '햇살', gender: 'female', birthDate: demoBirthDate(10) },
    { id: 'demo-q5', name: '새봄', gender: 'female', birthDate: demoBirthDate(10) },
  ],
};

function demoBirthDate(monthsAgo: number) {
  const d = new Date();
  d.setMonth(d.getMonth() - monthsAgo);
  return d.toISOString().slice(0, 10);
}

/** 배치를 임시로 담아두는 브라우저 저장소 키. 서버 저장이 생기면 사라진다. */
const STORAGE_KEY = 'babyrang.home.placements';
/** 자리가 고정된 슬롯(방·벽지·바닥·창문). 좌표가 없어 배치와 따로 저장한다. */
const ROOM_KEY = 'babyrang.home.room';
/**
 * 좌우 기록 버튼 구성. 원본은 계정(서버 /screen-preference)이고, 브라우저에는 첫 화면을 바로 그리려고 사본을 둔다.
 * 비로그인 데모는 브라우저에만 둔다.
 * 로그아웃·탈퇴 때 지워서 다음에 로그인하는 계정이 앞 계정의 구성을 잠깐이라도 보지 않게 한다(clearAuthCaches).
 */
const MENU_KEY = 'babyrang.home.menu';

/**
 * 저장소 키를 읽는다. 예전 키(babyrang.prototype.*)에만 값이 있으면
 * 새 키로 옮기고 예전 키는 지운다. 이미 꾸며 둔 방이 사라지지 않게 한다.
 */
function readStored(key: string): string | null {
  const value = localStorage.getItem(key);
  if (value !== null) return value;
  const legacyKey = key.replace('babyrang.home.', 'babyrang.prototype.');
  const legacy = localStorage.getItem(legacyKey);
  if (legacy === null) return null;
  localStorage.setItem(key, legacy);
  localStorage.removeItem(legacyKey);
  return legacy;
}

function loadSavedMenu(): ActionId[] {
  if (typeof window === 'undefined') return DEFAULT_MENU;
  try {
    const raw = readStored(MENU_KEY);
    const saved = raw ? (JSON.parse(raw) as ActionId[]) : null;
    // 예전 구성에는 설정이 들어 있었다. 이제 설정은 고정이라 걸러낸다.
    const picked = Array.isArray(saved) ? saved.filter((id) => DEFAULT_MENU.includes(id)) : [];
    const isLegacyDefault = LEGACY_DEFAULT_MENUS.some(
      (legacy) => picked.length === legacy.length && picked.every((id, i) => id === legacy[i]),
    );
    return picked.length && !isLegacyDefault ? picked : DEFAULT_MENU;
  } catch {
    return DEFAULT_MENU;
  }
}

/**
 * 이 기기에 남은 마지막 구성. 없으면 null — 처음 여는 기기는 기본 구성을 그렸다가 바꾸지 않고 서버 값을 기다린다.
 * 로그아웃 때 지우므로(clearAuthCaches) 남아 있으면 지금 계정의 구성이다.
 */
function loadCachedMenu(): ActionId[] | null {
  try {
    const raw = readStored(MENU_KEY);
    const cached = raw ? toMenu(JSON.parse(raw)) : [];
    return cached.length ? cached : null;
  } catch {
    return null;
  }
}

/** 서버에서 받은 구성 — 앱이 모르는 값(다른 버전에서 저장한 것)은 걸러 낸다 */
function toMenu(value: unknown): ActionId[] {
  if (!Array.isArray(value)) return [];
  const known = new Set<string>(MENU_OPTIONS.map((o) => o.id));
  return value.filter((id): id is ActionId => typeof id === 'string' && known.has(id)).slice(0, MENU_SLOTS);
}


function saveMenuToServer(menu: ActionId[]) {
  fetch('/api/screen-preference', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ recordMenu: menu }),
  })
    // 위젯 기록 버튼은 이 구성의 앞 네 개다 — 저장되면 위젯도 다시 그린다
    .then((res) => res.ok && reloadNativeWidget())
    .catch(() => {
      /* 실패해도 이 기기에는 남아 있다. 다음에 바꿀 때 다시 올라간다. */
    });
}

/** 벽지·바닥재. pixelArt 면 쿼터뷰 도트 무늬라 1:1 로 깐다(예전 저장값에는 없다). */
type Slot = { id: string; imageUrl: string | null; pixelArt?: boolean } | null;
type Slots = { wallpaper: Slot; flooring: Slot };
const EMPTY_SLOTS: Slots = { wallpaper: null, flooring: null };

/**
 * 어드민 분류 → 고정 슬롯 이름. 여기 없는 분류는 자유 배치다.
 * 창문은 벽 아무 데나 걸 수 있어야 해서 배치 쪽으로 뺐다.
 */
const SLOT_OF: Record<string, keyof Slots> = {
  WALLPAPER: 'wallpaper',
  FLOORING: 'flooring',
};

/**
 * 저장해 둔 배치를 읽는다.
 * 첫 렌더에서 바로 쓰려고 effect 가 아니라 useState 초기값으로 넣는다 —
 * effect 에서 setState 하면 빈 방이 한 번 그려졌다가 덮인다.
 */
function loadSavedSlots(): Slots {
  if (typeof window === 'undefined') return EMPTY_SLOTS;
  try {
    const raw = readStored(ROOM_KEY);
    if (!raw) return EMPTY_SLOTS;
    const parsed = JSON.parse(raw);
    // 예전 형식(방 배경 하나)이나 지금 없어진 room 키는 버린다
    if (parsed && 'imageUrl' in parsed) return EMPTY_SLOTS;
    return { ...EMPTY_SLOTS, ...parsed };
  } catch {
    return EMPTY_SLOTS;
  }
}

/**
 * 저장된 방을 브라우저에도 남긴다. 다음에 열 때 서버 응답 전에 먼저 그리고, 데모(비로그인)는 이게 저장소다.
 * 꾸미는 도중에는 쓰지 않는다 — 저장하기를 누르기 전 변경이 새로고침 뒤에 남으면 저장된 줄 안다.
 */
function persistRoom(placements: Placement[], slots: Slots) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(placements));
    localStorage.setItem(ROOM_KEY, JSON.stringify(slots));
  } catch {
    /* 용량 초과 등은 무시한다 — 다음 저장에서 다시 시도된다 */
  }
}

/**
 * 보석이 모자라 충전하러 갈 때 꾸미던 방을 잠시 맡겨 두는 곳.
 * 웹 결제(토스)는 다른 화면으로 갔다가 /home?gems=1 로 새로 들어오므로, 맡겨 두지 않으면 꾸민 게 사라진다.
 * 돌아오면 편집 모드로 다시 열어 바로 구매할 수 있게 한다. 오래된 것은 버린다 — 한참 뒤 홈에 왔는데 편집 모드가 뜨면 이상하다.
 */
const EDIT_DRAFT_KEY = 'babyrang.home.editDraft';
const EDIT_DRAFT_TTL_MS = 30 * 60 * 1000;

type EditSnapshot = { placements: Placement[]; slots: Slots };
/** cell 은 꾸미던 방 — 메인이 아닌 방을 꾸미다 충전하러 갔으면 그 방으로 돌아온다 */
type EditDraft = EditSnapshot & { childId: string; snapshot: EditSnapshot; at: number; cell?: RoomCell };

function stashEditDraft(draft: EditDraft) {
  try {
    sessionStorage.setItem(EDIT_DRAFT_KEY, JSON.stringify(draft));
  } catch {
    /* 못 맡겨도 앱 결제는 화면을 떠나지 않아 그대로 남는다 */
  }
}

/** 맡겨 둔 방을 꺼낸다. 한 번 꺼내면 지운다. */
function takeEditDraft(childId: string): EditDraft | null {
  try {
    const raw = sessionStorage.getItem(EDIT_DRAFT_KEY);
    sessionStorage.removeItem(EDIT_DRAFT_KEY);
    const draft = raw ? (JSON.parse(raw) as EditDraft) : null;
    if (!draft || draft.childId !== childId || Date.now() - draft.at > EDIT_DRAFT_TTL_MS) return null;
    return draft;
  } catch {
    return null;
  }
}

/**
 * 가족의 방(셀) 하나 — 지금 보는 방 둘레에 꾸민 그대로 그린다.
 * isMain 은 메인 방(아이들이 지내고 먼저 보이는 방)이다.
 */
export type CellShell = {
  cellX: number;
  cellY: number;
  isMain: boolean;
  wallpaper: Slot;
  flooring: Slot;
  placements: Placement[];
};

const toSlot = (it?: { id: string; imageUrl: string | null; pixelArt?: boolean } | null): Slot =>
  it ? { id: it.id, imageUrl: it.imageUrl, pixelArt: it.pixelArt ?? false } : null;
const HOME_CELL: RoomCell = { x: 0, y: 0 };
/** 방(셀) 하나를 붙이는 값(보석). 서버 rooms.service 의 ROOM_PRICE 와 같다. */
const ROOM_PRICE = 100;
const sameCell = (a: RoomCell, b: RoomCell) => a.x === b.x && a.y === b.y;

function clearEditDraft() {
  try {
    sessionStorage.removeItem(EDIT_DRAFT_KEY);
  } catch {
    /* 무시 */
  }
}

/**
 * 꾸민 방에서 새로 사야 하는 아이템. 서버 저장 검사(assertOwnsPaidItems)와 같은 기준이다 —
 * 편집 전보다 개수가 늘어난 유료 아이템 중 가족이 아직 안 가진 것. 같은 가구를 여러 개 놓아도 한 번만 산다.
 * 편집 전부터 있던 것은 그 사이 유료가 됐어도 그대로 둔다.
 */
function itemsToBuy(
  draft: EditSnapshot,
  before: EditSnapshot | null,
  catalog: Map<string, RoomItem>,
  owned: Set<string>,
): RoomItem[] {
  const count = (room: EditSnapshot | null) => {
    const m = new Map<string, number>();
    if (!room) return m;
    const ids = [
      ...room.placements.map((p) => p.itemId),
      ...[room.slots.wallpaper?.id, room.slots.flooring?.id].filter((id): id is string => !!id),
    ];
    for (const id of ids) m.set(id, (m.get(id) ?? 0) + 1);
    return m;
  };
  const was = count(before);
  return [...count(draft)]
    .filter(([id, n]) => n > (was.get(id) ?? 0))
    .map(([id]) => catalog.get(id))
    .filter((item): item is RoomItem => !!item && item.priceCoins > 0 && !owned.has(item.id));
}

/**
 * 새로 놓는 아이템의 처음 자리(칸 좌표, 방 왼쪽 끝이 0).
 * 벽에 거는 것은 왼쪽 벽 가운데쯤, 나머지는 바닥 한가운데 격자 점에 아랫변 가운데를 둔다.
 */
function initialTile(item: RoomItem) {
  const r = isoRoom(0);
  const pw = item.tileW * TILE;
  const ph = item.tileH * TILE;
  const wx = r.cx - 96;
  const a = isWallItem(item)
    ? snapWall(r, wx, wallBaseY(r, wx) - 24, pw, ph)
    : snapFloor(r, r.cx, (r.back.y + r.front.y) / 2, pw / 2, pw / 2);
  return anchorToTile(0, a, pw, ph);
}

/**
 * 브라우저에 저장된 배치의 좌표 기준. 6 부터 벽이 11칸이다(그 전 배치는 WALL_SHIFT 만큼 내려 옮긴다).
 * 2·3·4·5 는 잠깐 로컬에서만 쓴 벽 15·12·11·9칸(5·2·1칸 내림, 1칸 올림) — 그 차이만큼 옮긴다.
 */
const LAYOUT_VERSION_KEY = 'babyrang.home.layoutVersion';
const LAYOUT_VERSION = '6';
const LAYOUT_SHIFT_FROM: Record<string, number> = {
  '2': WALL_SHIFT - 5,
  '3': WALL_SHIFT - 2,
  '4': WALL_SHIFT - 1,
  '5': WALL_SHIFT + 1,
};

function loadSavedPlacements(): Placement[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = readStored(STORAGE_KEY);
    // 반전이 생기기 전에 저장된 배치에는 flipX 가 없다
    const list = raw
      ? (JSON.parse(raw) as Placement[]).map((p) => ({ ...p, flipX: p.flipX ?? false }))
      : [];
    // 벽이 10칸이던 때 저장한 배치 — 벽이 늘어난 만큼 내려야 가구가 벽에 파묻히지 않는다(서버 배치는 마이그레이션으로 옮겼다)
    const version = localStorage.getItem(LAYOUT_VERSION_KEY);
    if (version !== LAYOUT_VERSION) {
      const shift = (version ? LAYOUT_SHIFT_FROM[version] : undefined) ?? WALL_SHIFT;
      const moved = list.map((p) => ({ ...p, tileY: Math.max(0, p.tileY + shift) }));
      localStorage.setItem(LAYOUT_VERSION_KEY, LAYOUT_VERSION);
      if (list.length) localStorage.setItem(STORAGE_KEY, JSON.stringify(moved));
      return moved;
    }
    return list;
  } catch {
    // 저장값이 깨졌으면 빈 방으로 시작한다
    return [];
  }
}

/**
 * 저장해 둔 방의 그림을 모듈이 로드되는 즉시 받기 시작한다.
 * 컴포넌트 effect 까지 기다리면 하이드레이션·측정이 끝난 뒤에야 요청이 나가서
 * 회색 기본 방이 한참 보였다가 벽지·바닥이 뒤늦게 덮인다.
 * 로그인 회원도 마지막으로 본 방이 같은 키에 남아 있어 여기서 같이 당겨진다.
 */
if (typeof window !== 'undefined') {
  try {
    const slots = loadSavedSlots();
    preloadSprites([
      slots.wallpaper?.imageUrl ?? null,
      slots.flooring?.imageUrl ?? null,
      ...loadSavedPlacements().map(imageOf),
    ]);
  } catch {
    /* 저장소를 못 읽으면 평소처럼 effect 에서 받는다 */
  }
}

/** 방의 기록 버튼 → 기록 화면의 기록 종류. 누르면 기본값으로 바로 저장한다. */
const GROWTH_TYPE_OF: Record<Exclude<ActionId, 'settings'>, GrowthType> = {
  formula: 'FORMULA',
  breast: 'BREASTFEEDING',
  pumped: 'PUMPED_FEEDING',
  pumping: 'PUMPING',
  babyfood: 'BABY_FOOD',
  sleep: 'SLEEP',
  diaper: 'DIAPER',
  bath: 'BATH',
  temperature: 'TEMPERATURE',
  medication: 'MEDICATION',
  water: 'WATER',
  milk: 'MILK',
  snack: 'SNACK',
  play: 'PLAY',
  hospital: 'HOSPITAL',
  etc: 'ETC',
};

/** 기록 종류 → 방의 반응 id. 홈 버튼이 없는 종류(터미타임)는 반응이 없다. */
const ACTION_OF_TYPE = Object.fromEntries(
  Object.entries(GROWTH_TYPE_OF).map(([action, type]) => [type, action]),
) as Partial<Record<GrowthType, Exclude<ActionId, 'settings'>>>;

/** 받침 유무로 조사를 고른다 — '엄마가', '할아버지가', '민준님이' */
function josa(word: string, withBatchim: string, withoutBatchim: string) {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  const hasBatchim = code >= 0 && code <= 11171 && code % 28 !== 0;
  return word + (hasBatchim ? withBatchim : withoutBatchim);
}

export default function HomeClient() {
  // 홈은 스크롤이 없는 전체화면이다. 셸 스크롤 컨테이너가 움직여 화면이 흔들리지 않게 잠근다.
  useLockAppScroll();
  const { children, selectedChild, selectChild } = useSelectedChild();
  const { isAuthenticated, isLoaded: isAuthLoaded } = useAuth();
  const router = useRouter();
  // 주소(?kids=)로 고른 미리보기 구성. 없으면 로그인 여부로 정한다(아래 demoSet).
  const [urlDemoSet, setUrlDemoSet] = useState<DemoChild[] | null>(null);
  const [demoId, setDemoId] = useState('');
  const [openAction, setOpenAction] = useState<ActionId | null>(null);
  const [decorating, setDecorating] = useState(false);
  // 편집 모드에 들어갈 때는 고른 탭 없이 시작한다. 탭을 눌러야 시트가 열린다.
  const [sheetCategory, setSheetCategory] = useState<CategoryTabId | null>(null);
  const [removeTarget, setRemoveTarget] = useState<Placement | null>(null);
  // 기록 버튼 구성. 이 기기에 남은 사본이 있으면 그것부터 그리고, 서버 값을 받으면 맞춘다.
  // 사본이 없는 첫 실행은 서버 값을 받기 전까지 null 이라 버튼을 그리지 않는다 —
  // 기본 구성을 먼저 그렸다가 사용자 구성으로 바뀌며 버튼이 뒤바뀌어 보이는 것을 막는다(편집 버튼만 늘 보인다).
  const [menu, setMenu] = useState<ActionId[] | null>(null);
  // 서버 렌더와 어긋나지 않게 마운트 뒤에 읽되, 그리기 전에 넣어 빈 화면이 한 번도 보이지 않게 한다
  useLayoutEffect(() => {
    const cached = loadCachedMenu();
    if (cached) setMenu((prev) => prev ?? cached);
  }, []);
  // 보유 목록과 재화. 비로그인 데모는 무료 아이템만 쓸 수 있다.
  const [ownedItemIds, setOwnedItemIds] = useState<string[]>([]);
  const [coins, setCoins] = useState(0);
  // 마이페이지·보석함은 주소에 올려 둔다. 하위 페이지에서 뒤로 오면 그대로 다시 뜬다.
  const { open: panels, openPanel, closePanel } = useHistoryPanels();
  const charging = panels.gems;
  const myPageOpen = panels.my;
  // 설정·보석함은 화면 전체를 덮는다 — 그동안 방과 방 위 버튼은 그리지 않는다(PixelScreen covered)
  const covered = myPageOpen || charging;
  const [gemsOpenedFromSettings, setGemsOpenedFromSettings] = useState(false);
  const [editing, setEditing] = useState(false);
  // 기록 버튼 구성을 고르는 시트(홈의 MENU 버튼)
  const [menuOpen, setMenuOpen] = useState(false);
  const [placements, setPlacements] = useState<Placement[]>(loadSavedPlacements);
  // 방에 날씨 창문이 있으면 현재 위치의 날씨를 받아 창문 밖 하늘에 반영한다
  const windowSky = useWindowSky(placements.some((p) => p.dynamicSlot === 'WEATHER'));
  const [slots, setSlots] = useState<Slots>(loadSavedSlots);
  // 서버의 방 버전. 공동 양육자가 먼저 바꿨으면 저장이 거절된다.
  const [version, setVersion] = useState(0);
  // 가족의 방(셀)들과 지금 보는 방. 방마다 벽·바닥·가구가 따로다.
  // 홈은 늘 메인 방을 보고, 꾸미기에서만 다른 방을 눌러 옮겨 가 꾸민다.
  const [cell, setCell] = useState<RoomCell>(HOME_CELL);
  const cellRef = useRef(cell);
  useEffect(() => {
    cellRef.current = cell;
  }, [cell]);
  const [cells, setCells] = useState<CellShell[]>([]);
  const mainShell = cells.find((c) => c.isMain);
  const mainCell = useMemo<RoomCell>(
    () => (mainShell ? { x: mainShell.cellX, y: mainShell.cellY } : HOME_CELL),
    [mainShell],
  );
  const onMain = sameCell(cell, mainCell);
  const [saving, setSaving] = useState(false);
  // 꾸미기 카탈로그(가격 확인용). 편집에 들어갈 때와 탭을 열 때, 구매 직전에 새로 받는다.
  const [catalog, setCatalog] = useState<Map<string, RoomItem>>(() => new Map());
  const applyCatalog = useCallback((list: RoomItem[] | null) => {
    if (list?.length) setCatalog(new Map(list.map((i) => [i.id, i])));
  }, []);


  // 미리보기 구성은 주소에서 읽는다. 서버 렌더와 어긋나지 않게 마운트 뒤에 바꾼다.
  useEffect(() => {
    const set = DEMO_SETS[new URLSearchParams(location.search).get('kids') ?? ''];
    if (!set) return;
    setUrlDemoSet(set);
    setDemoId(set[0].id);
  }, []);
  const demoSet = urlDemoSet ?? (isAuthenticated ? DEMO_SETS.single : DEMO_SETS.quints);

  const isDemo = !selectedChild;
  const kidList: DemoChild[] = isDemo ? demoSet : children;
  const child = selectedChild ?? demoSet.find((c) => c.id === demoId) ?? demoSet[0];
  const age = useMemo(() => calcChildAge(child.birthDate), [child.birthDate]);

  const twinGroups = useMemo(() => groupTwins(kidList), [kidList]);
  const toGroup = (g: DemoChild[]) => ({
    key: g[0].id,
    kids: g.map((c) => ({ name: c.name, gender: c.gender })),
  });
  const currentGroup = useMemo(
    () => twinGroups.find((g) => g.some((c) => c.id === child.id)) ?? [child],
    [twinGroups, child],
  );
  // 방은 가족에 하나다. 아이를 골라도 방은 그대로고, 가족의 아이가 모두 나온다.
  // 개월수는 아이마다 따로 잰다(이른둥이 교정 등으로 달라질 수 있다).
  const roomKids = useMemo(
    () =>
      kidList.map((c) => ({
        id: c.id,
        name: c.name,
        gender: c.gender,
        months: calcChildAge(c.birthDate).months,
      })),
    [kidList],
  );
  const handleSelectKids = (key: string) => {
    if (isDemo) {
      setDemoId(key);
      return;
    }
    const next = children.find((c) => c.id === key);
    if (next) selectChild(next);
  };

  // 디자인은 횟수가 아니라 '마지막 기록으로부터 지난 시간'을 보여준다.
  // 데모(아이 없음)는 고정 예시값, 실제 아이는 그 아이의 마지막 기록 시각.
  const { records: lastRecords, now, refresh: refreshLastRecords, applySummary } = useLastRecords(
    selectedChild?.id,
  );
  const stats = useMemo(() => {
    if (isDemo) {
      return [
        { label: '수면', value: '1시간 43분 전' },
        { label: '수유', value: '3시간 42분 전' },
        { label: '기저귀', value: '48시간 25분 전' },
      ];
    }
    const show = (iso: string | null | undefined) =>
      formatElapsed(iso ?? null, now);
    return [
      { label: '수면', value: show(lastRecords?.sleepAt) },
      { label: '수유', value: show(lastRecords?.feedingAt) },
      { label: '기저귀', value: show(lastRecords?.diaperAt) },
    ];
  }, [isDemo, lastRecords, now]);


  useEffect(() => {
    preloadSprites(placements.map(imageOf));
  }, [placements]);

  useEffect(() => {
    if (!menu) return;
    try {
      localStorage.setItem(MENU_KEY, JSON.stringify(menu));
    } catch {
      /* 용량 초과 등은 무시한다 */
    }
  }, [menu]);

  // 계정에 저장된 기록 버튼 구성을 받아 온다. 기기마다 달라 보이지 않게 서버 값이 이긴다.
  // 가입할 때 기본 구성이 DB 에 저장되므로 보통은 바로 사용자 값이 온다.
  // 그 전에 가입해 서버에 아직 없는 사용자는 이 기기의 구성(없으면 기본 구성)을 한 번 올려 둔다.
  // 비로그인 데모는 이 기기의 구성을 쓴다. 받아 오는 사이 사용자가 먼저 바꿨으면 그 값을 지킨다.
  const menuTouchedRef = useRef(false);
  useEffect(() => {
    if (!isAuthLoaded) return;
    if (!isAuthenticated) {
      if (!menuTouchedRef.current) setMenu(loadSavedMenu());
      return;
    }
    let alive = true;
    fetch('/api/screen-preference', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!alive || menuTouchedRef.current) return;
        const saved = toMenu(d?.recordMenu);
        if (saved.length) {
          setMenu(saved);
          return;
        }
        const local = loadSavedMenu();
        setMenu(local);
        if (d) saveMenuToServer(local);
      })
      // 못 받으면 이 기기에 남은 마지막 구성으로 그린다. 버튼이 아예 안 뜨는 것보다 낫다.
      .catch(() => {
        if (alive && !menuTouchedRef.current) setMenu(loadSavedMenu());
      });
    return () => {
      alive = false;
    };
  }, [isAuthLoaded, isAuthenticated]);

  // 메뉴 시트에서 바꿀 때마다 계정에 저장한다. 연달아 고르는 동안은 모았다가 한 번에 보낸다.
  const menuSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleChangeMenu = useCallback(
    (next: ActionId[]) => {
      menuTouchedRef.current = true;
      setMenu(next);
      if (!isAuthenticated) return;
      if (menuSaveTimer.current) clearTimeout(menuSaveTimer.current);
      menuSaveTimer.current = setTimeout(() => saveMenuToServer(next), 500);
    },
    [isAuthenticated],
  );

  // 카탈로그를 한 번 받아 배치 정보를 최신으로 맞춘다.
  // 예전 형식으로 저장된 배치에는 분류가 없어서, 러그인 줄 모르고 아이를 가렸다.
  // 아이템의 이름·칸 수·그림은 카탈로그가 원본이므로 여기서 다시 채운다.
  useEffect(() => {
    fetch('/api/room-items')
      .then((r) => r.json())
      .then((d) => {
        const byId = new Map<string, RoomItem>(
          ((d.items ?? []) as RoomItem[]).map((i) => [i.id, i]),
        );
        setPlacements((prev) =>
          prev.map((p) => {
            const item = byId.get(p.itemId);
            if (!item) return p;
            return {
              ...p,
              name: item.name,
              spriteKey: item.spriteKey,
              imageUrl: item.imageUrl,
              category: item.category,
              tileW: item.tileW,
              tileH: item.tileH,
              affordances: item.affordances,
              dynamicSlot: item.dynamicSlot ?? null,
              surface: item.surface ?? null,
              sideImageUrl: item.sideImageUrl ?? null,
              sideTileW: item.sideTileW ?? null,
              sideTileH: item.sideTileH ?? null,
              backImageUrl: item.backImageUrl ?? null,
              ...pixelFields(item),
            };
          }),
        );
        // 벽지·바닥도 같은 이유로 그림 주소를 카탈로그에 맞춘다.
        // 이미지를 줄여 다시 올리면 주소가 바뀌는데, 예전 주소를 들고 있으면 계속 큰 원본을 받는다.
        const fresh = (slot: Slot): Slot => {
          const item = slot && byId.get(slot.id);
          const pixelArt = item?.pixelArt ?? false;
          return item && (item.imageUrl !== slot.imageUrl || pixelArt !== (slot.pixelArt ?? false))
            ? { ...slot, imageUrl: item.imageUrl, pixelArt }
            : slot;
        };
        setSlots((prev) => {
          const next = { wallpaper: fresh(prev.wallpaper), flooring: fresh(prev.flooring) };
          return next.wallpaper === prev.wallpaper && next.flooring === prev.flooring ? prev : next;
        });
      })
      .catch(() => {
        /* 카탈로그를 못 받아도 저장된 배치는 그대로 쓴다 */
      });
  }, []);

  // 서버의 방(GET /api/rooms 응답, 또는 다른 기기가 저장해 소켓으로 온 방)을 화면에 그린다.
  const applyCells = useCallback((list: RoomChange['cells']) => {
    if (!list) return;
    const next = list.map((c) => ({
      cellX: c.cellX,
      cellY: c.cellY,
      isMain: c.isMain ?? false,
      wallpaper: toSlot(c.wallpaper),
      flooring: toSlot(c.flooring),
      placements: ((c.placements ?? []) as ServerPlacement[]).map(fromServerPlacement),
    }));
    setCells(next);
    preloadSprites(
      next.flatMap((c) => [c.wallpaper?.imageUrl ?? null, c.flooring?.imageUrl ?? null, ...c.placements.map(imageOf)]),
    );
  }, []);
  const applyRoom = useCallback(
    (data: Pick<RoomChange<unknown>, 'room' | 'placements' | 'version' | 'cell' | 'cells'>) => {
      const loaded = ((data.placements ?? []) as ServerPlacement[]).map(fromServerPlacement);
      const nextSlots: Slots = {
        wallpaper: toSlot(data.room?.wallpaper),
        flooring: toSlot(data.room?.flooring),
      };
      setPlacements(loaded);
      setSlots(nextSlots);
      setVersion(data.version ?? 0);
      applyCells(data.cells);
      const at = data.cell ? { x: data.cell.x, y: data.cell.y } : HOME_CELL;
      if (!sameCell(at, cellRef.current)) setCell(at);
      cellRef.current = at;
      // 브라우저에는 메인 방만 남긴다 — 다음에 열 때 서버 응답 전에 먼저 그리는 방이다
      const main = data.cells?.find((c) => c.isMain);
      if (!main || sameCell(at, { x: main.cellX, y: main.cellY })) persistRoom(loaded, nextSlots);
      preloadSprites([
        ...loaded.map(imageOf),
        ...Object.values(nextSlots).map((v) => v?.imageUrl ?? null),
      ]);
      return { placements: loaded, slots: nextSlots };
    },
    [applyCells],
  );

  // 서버에 저장된 방을 불러온다. 데모(비로그인)는 브라우저 저장만 쓴다.
  const childId = selectedChild?.id;
  // at 을 주지 않으면 메인 방이다. 없어진 방이면(다른 기기가 지운 경우 등) 메인 방을 다시 부른다.
  const loadRoom = useCallback(
    (id: string, isAlive: () => boolean = () => true, at: RoomCell | null = null) =>
      fetch(at ? `/api/rooms/${id}?cellX=${at.x}&cellY=${at.y}` : `/api/rooms/${id}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (!isAlive() || !data) return null;
          const known = !at || (data.cells as RoomChange['cells'])?.some((c) => c.cellX === at.x && c.cellY === at.y);
          if (!known) {
            return fetch(`/api/rooms/${id}`)
              .then((r) => (r.ok ? r.json() : null))
              .then((main) => (isAlive() && main ? applyRoom(main) : null));
          }
          return applyRoom(data);
        })
        .catch(() => {
          /* 불러오기 실패는 빈 방으로 둔다 — 저장은 여전히 가능하다 */
          return null;
        }),
    [applyRoom],
  );
  useEffect(() => {
    if (!childId) return;
    let alive = true;
    void loadRoom(childId, () => alive).then(async () => {
      if (!alive) return;
      // 충전하러 갔다 돌아왔으면(토스 결제) 꾸미던 방으로 편집 모드를 다시 연다
      const draft = takeEditDraft(childId);
      if (!draft) return;
      if (draft.cell && !sameCell(draft.cell, cellRef.current)) await loadRoom(childId, () => alive, draft.cell);
      if (!alive) return;
      setPlacements(draft.placements);
      setSlots(draft.slots);
      setEditSnapshot(draft.snapshot);
      setSheetCategory(null);
      setEditing(true);
      loadRoomItems().then(applyCatalog);
      void refreshRoomItems().then(applyCatalog);
    });
    return () => {
      alive = false;
    };
  }, [childId, loadRoom, applyCatalog]);

  // 보유 목록과 재화 잔액. 결제한 충전분도 서버가 여기서 메워 준다.
  const loadInventory = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/rooms/inventory/${id}`);
      if (!res.ok) return;
      const data = await res.json();
      setOwnedItemIds(data.ownedItemIds ?? []);
      setCoins(data.coins ?? 0);
    } catch {
      /* 못 받아도 무료 아이템은 그대로 쓸 수 있다 */
    }
  }, []);

  useEffect(() => {
    if (!childId) return;
    loadInventory(childId);
  }, [childId, loadInventory]);

  const reloadInventory = useCallback(() => {
    if (childId) loadInventory(childId);
  }, [childId, loadInventory]);

  // 토스 결제를 마치고 돌아오면(?gems=1) 보석함이 열린 채로 뜬다(useHistoryPanels).
  // 잔액은 위의 인벤토리 조회가 서버에서 적립까지 마친 값으로 받아 온다.
  // 결제 쿼리만 지운다 — 새로고침에 결제 결과가 다시 처리되지 않게.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (!params.has('paymentStatus') && !params.has('orderId')) return;
    for (const k of ['paymentStatus', 'orderId']) params.delete(k);
    const qs = params.toString();
    history.replaceState({}, '', `${location.pathname}${qs ? `?${qs}` : ''}`);
  }, []);

  // 보석함은 꾸미기 시트(z-70)보다 아래에 그려진다. 겹쳐 두면 시트에 가리므로
  // 여는 동안만 시트를 접고, 닫을 때 원래 보던 화면으로 되돌린다.
  // 로그인 전 미리보기에서 기록·보석·아이 카드를 누르면 로그인 화면으로 보낸다.
  // 로그인 여부를 아직 모르면(첫 로딩) 아무것도 하지 않는다.
  const goLogin = useCallback(() => {
    if (isAuthLoaded) router.push('/login');
  }, [isAuthLoaded, router]);
  const openGems = useCallback(() => {
    if (!isAuthenticated) return goLogin();
    setGemsOpenedFromSettings(false);
    openPanel('gems');
  }, [isAuthenticated, goLogin, openPanel]);
  const openGemsFromSettings = useCallback(() => {
    if (!isAuthenticated) return goLogin();
    setGemsOpenedFromSettings(true);
    openPanel('gems');
  }, [isAuthenticated, goLogin, openPanel]);

  // 저장 안내 토스트 — 2.5초 뒤 사라진다. 연달아 저장하면 시간을 새로 잰다.
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = useCallback((text: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ id: Date.now(), text });
    toastTimerRef.current = setTimeout(() => setToast(null), 2500);
  }, []);
  useEffect(
    () => () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    },
    [],
  );

  // 기록을 저장하면 방의 아이(다둥이는 모두)가 그 기록의 반응을 보여 준다
  const [reaction, setReaction] = useState<RoomReaction | null>(null);

  // 기록 버튼 — 시트 없이 기본값으로 바로 저장한다(기록 화면의 빠른 버튼과 같다).
  const creatingRef = useRef(false);
  const queuedSleepTapRef = useRef(false);
  const pendingSleepRecordRef = useRef<{ childId: string; recordId: string } | null>(null);
  const finishedSleepRecordRef = useRef<string | null>(null);
  const createQuickRecordRef = useRef<(
    type: GrowthType,
    action: Exclude<ActionId, 'settings'>,
    label: string,
  ) => Promise<void>>(async () => {});
  const createQuickRecord = useCallback(
    async (type: GrowthType, action: Exclude<ActionId, 'settings'>, label: string) => {
      if (!childId) return;
      if (creatingRef.current) {
        // 수면은 연속 두 번 눌러 종료하므로 첫 저장 중 들어온 두 번째 탭을 보존한다.
        if (type === 'SLEEP') queuedSleepTapRef.current = true;
        return;
      }
      if (type !== 'SLEEP') pendingSleepRecordRef.current = null;
      creatingRef.current = true;
      const now = new Date().toISOString();
      const fd = new FormData();
      const data = buildDefaultRecordData(type);
      const summarySleepRecordId =
        lastRecords?.childId === childId && lastRecords.canEndSleep
          ? lastRecords.pendingSleepRecordId
          : null;
      const pendingSleepRecordId =
        type === 'SLEEP'
          ? (pendingSleepRecordRef.current?.childId === childId
              ? pendingSleepRecordRef.current.recordId
              : summarySleepRecordId !== finishedSleepRecordRef.current
                ? summarySleepRecordId
                : null)
          : null;
      if (pendingSleepRecordId) {
        fd.append('endAt', now);
      } else {
        fd.append('childId', childId);
        fd.append('type', type);
        fd.append('quickRecord', 'true');
        fd.append('startAt', now);
        if (TYPE_CONFIG[type].showEndPicker) fd.append('endAt', now);
        fd.append('memo', '');
        fd.append('data', JSON.stringify(data));
        fd.append('keepImageUrls', JSON.stringify([]));
      }
      let succeeded = false;
      try {
        const res = await fetch(
          pendingSleepRecordId ? `/api/growth-records/${pendingSleepRecordId}` : '/api/growth-records',
          {
            method: pendingSleepRecordId ? 'PATCH' : 'POST',
            body: fd,
            headers: realtimeHeaders(),
          },
        );
        if (res.ok) {
          succeeded = true;
          // 수면 종료는 기존 기록을 닫는 것이라 새 기록으로 세지 않는다.
          if (!pendingSleepRecordId) track('record_create', { record_type: type, source: 'home_quick' });
          const savedRecord = await res.json().catch(() => null);
          if (type === 'SLEEP') {
            if (pendingSleepRecordId) {
              pendingSleepRecordRef.current = null;
              finishedSleepRecordRef.current = pendingSleepRecordId;
            } else {
              pendingSleepRecordRef.current =
                typeof savedRecord?.id === 'string' ? { childId, recordId: savedRecord.id } : null;
            }
          }
          showToast(pendingSleepRecordId ? '수면 종료 기록 완료' : `${label} 기록 완료`);
          const kind = data.kind;
          setReaction({
            key: Date.now(),
            kidId: childId,
            id: action,
            variant: kind === 'POO' || kind === 'BOTH' ? kind : 'PEE',
          });
          // 종료 탭이 대기 중이면 첫 응답의 요약 조회가 종료 후 상태를 덮지 않게 건너뛴다.
          const hasQueuedSleepTap = type === 'SLEEP' && queuedSleepTapRef.current;
          if (!hasQueuedSleepTap) {
            reloadWidget();
            void refreshLastRecords();
          }
          // 그날 첫 기록이면 보석 1개가 들어온다. 상단 잔액을 바로 맞춘다.
          reloadInventory();
        }
      } finally {
        const replaySleepTap = succeeded && queuedSleepTapRef.current;
        queuedSleepTapRef.current = false;
        creatingRef.current = false;
        if (replaySleepTap) {
          window.setTimeout(() => {
            void createQuickRecordRef.current('SLEEP', 'sleep', ACTION_LABEL.sleep);
          }, 0);
        }
      }
    },
    [childId, lastRecords, refreshLastRecords, reloadInventory, showToast],
  );
  createQuickRecordRef.current = createQuickRecord;

  // 같은 아이를 함께 보는 다른 기기(공동 양육자·내 다른 기기)의 기록 — 서버가 보낸 요약을 그대로 쓰고,
  // 새 기록이면 내가 기록했을 때와 같은 반응을 보여 준다.
  useGrowthRecordChanges(
    childId,
    (change) => {
      applySummary(change.summary);
      // 진행 중이던 수면을 다른 기기가 끝냈거나 지웠으면, 다음 수면 탭이 그 기록을 다시 종료하지 않게 한다.
      if (
        pendingSleepRecordRef.current &&
        pendingSleepRecordRef.current.recordId !== change.summary.pendingSleepRecordId
      ) {
        pendingSleepRecordRef.current = null;
      }
      reloadNativeWidget();
      if (change.action === 'created') reloadInventory();
      const record = change.record as { type: GrowthType; data?: { kind?: string } | null } | null;
      if (!change.react || !record) return;
      const sleepEnded = change.action === 'updated';
      const who = josa(change.actor.label, '이', '가');
      const what = sleepEnded ? '수면 종료' : TYPE_CONFIG[record.type].label;
      showToast(`${who} ${josa(what, '을', '를')} 기록했어요`);
      const action = ACTION_OF_TYPE[record.type];
      if (!action) return;
      const kind = record.data?.kind;
      setReaction({
        key: Date.now(),
        kidId: change.childId,
        id: action,
        variant: kind === 'POO' || kind === 'BOTH' ? kind : 'PEE',
      });
    },
    () => void refreshLastRecords(),
  );

  // 다른 기기가 저장한 방. 편집 중에는 꾸미던 것을 덮지 않게 미뤄 두고, 저장하지 않고 나갈 때 그린다.
  // 버전은 그대로 두므로 편집한 채로 저장하면 지금처럼 '다른 기기에서 먼저 바뀌었다'고 거절된다.
  const editingRef = useRef(false);
  useEffect(() => {
    editingRef.current = editing;
  }, [editing]);
  const pendingRoomRef = useRef<RoomChange | null>(null);
  useRoomChanges(
    childId,
    (change) => {
      // 다른 방(셀)이 바뀌었으면 방 목록(둘레에 그리는 벽지·바닥)만 바꾼다
      if (change.cell && !sameCell(change.cell, cellRef.current)) applyCells(change.cells);
      else if (editingRef.current) pendingRoomRef.current = change;
      else applyRoom(change);
    },
    () => {
      if (childId && !editingRef.current) void loadRoom(childId);
    },
  );

  const handleAction = useCallback((id: ActionId) => {
    // 설정은 입력 폼이 아니라 마이페이지로 간다.
    if (id === 'settings') {
      openPanel('my');
      return;
    }
    // 로그인 전에는 기록할 곳이 없다 — 로그인 화면으로 보낸다
    if (!isAuthenticated) return goLogin();
    // 로그인했지만 아이를 아직 등록하지 않았으면 안내 시트만 띄운다
    if (!childId) {
      setOpenAction(id);
      return;
    }
    void createQuickRecord(GROWTH_TYPE_OF[id], id, ACTION_LABEL[id]);
  }, [openPanel, isAuthenticated, goLogin, childId, createQuickRecord]);
  const handlePet = useCallback(() => {}, []);
  // 꾸미기 버튼 — 편집 모드로 들어간다. 저장은 X 를 누를 때 한 번에 한다.
  // 카탈로그와 이미지를 미리 받아 둬서 분류 탭을 눌렀을 때 바로 뜨게 한다.
  // 편집 모드에 들어갈 때의 방. 저장하지 않고 나가면 이걸로 되돌린다.
  const [editSnapshot, setEditSnapshot] = useState<EditSnapshot | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  // 보석이 모자랄 때 띄우는 안내. 얼마나 모자란지 담는다.
  const [shortage, setShortage] = useState<{ total: number; coins: number } | null>(null);
  // 꾸미기는 로그인해야 한다. 데모 방을 꾸며도 저장할 곳이 없다.
  const handleDecorate = useCallback(() => {
    if (!isAuthenticated) return goLogin();
    loadRoomItems().then(applyCatalog);
    setEditSnapshot({ placements, slots });
    setSheetCategory(null);
    setEditing(true);
  }, [isAuthenticated, goLogin, placements, slots, applyCatalog]);

  const discardEdit = useCallback(() => {
    if (editSnapshot) {
      setPlacements(editSnapshot.placements);
      setSlots(editSnapshot.slots);
    }
    setEditSnapshot(null);
    clearEditDraft();
    // 편집하는 사이 다른 기기가 저장한 방이 있으면 이제 그린다.
    const pending = pendingRoomRef.current;
    pendingRoomRef.current = null;
    if (pending) applyRoom(pending);
    setConfirmDiscard(false);
    setDecorating(false);
    setEditing(false);
  }, [editSnapshot, applyRoom]);

  // 복구하기 — 편집을 시작할 때의 방으로 되돌린다. 편집 모드는 그대로다.
  const handleRestoreEdit = useCallback(() => {
    if (!editSnapshot) return;
    setPlacements(editSnapshot.placements);
    setSlots(editSnapshot.slots);
    setDecorating(false);
    setFocusPlacementId(null);
  }, [editSnapshot]);

  // X — 저장은 저장하기 버튼으로만 한다. 바꾼 게 있으면 버릴지 먼저 묻는다.
  const handleExitEdit = useCallback(() => {
    const changed =
      !editSnapshot || editSnapshot.placements !== placements || editSnapshot.slots !== slots;
    if (changed) setConfirmDiscard(true);
    else discardEdit();
  }, [editSnapshot, placements, slots, discardEdit]);


  // 꾸미던 걸 저장하지 않은 채로는 다른 방으로 가지 않는다 — 옮기면 꾸민 게 사라진다
  const editChanged =
    editing && !!editSnapshot && (editSnapshot.placements !== placements || editSnapshot.slots !== slots);
  const blockedByEdit = useCallback(() => {
    if (!editChanged) return false;
    alert('꾸민 내용을 먼저 저장하거나 되돌린 뒤 다른 방으로 옮겨 주세요.');
    return true;
  }, [editChanged]);

  // 다른 방(셀)을 누르면 그 방으로 옮긴다. 꾸미는 중이면 그 방을 이어서 꾸민다.
  const [cellBusy, setCellBusy] = useState(false);
  const handleSelectCell = useCallback(
    async (at: RoomCell) => {
      if (!childId || cellBusy || sameCell(at, cell) || blockedByEdit()) return;
      setCellBusy(true);
      const loaded = await loadRoom(childId, undefined, at);
      setCellBusy(false);
      if (loaded && editingRef.current) setEditSnapshot(loaded);
      setFocusPlacementId(null);
    },
    [childId, cellBusy, cell, blockedByEdit, loadRoom],
  );

  // 꾸미기 밖에서는 늘 메인 방을 본다 — 꾸미기를 끝냈거나 다른 기기에서 메인 방을 바꿨으면 메인 방으로 돌아간다
  useEffect(() => {
    if (!childId || editing || onMain) return;
    let alive = true;
    void loadRoom(childId, () => alive);
    return () => {
      alive = false;
    };
  }, [childId, editing, onMain, loadRoom]);

  // 지금 꾸미는 방을 메인 방으로 — 아이들이 이 방으로 옮겨 오고, 홈에서 이 방이 먼저 보인다
  const handleMakeMain = useCallback(async () => {
    if (!childId || cellBusy || blockedByEdit()) return;
    setCellBusy(true);
    try {
      const res = await fetch(`/api/rooms/${childId}/main`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...realtimeHeaders() },
        body: JSON.stringify({ cellX: cell.x, cellY: cell.y }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        alert(data.message || '메인 방을 바꾸지 못했어요.');
        return;
      }
      applyCells(data.cells);
      persistRoom(placements, slots);
    } finally {
      setCellBusy(false);
    }
  }, [childId, cellBusy, blockedByEdit, cell, applyCells, placements, slots]);

  // 방 추가 — 빈 자리(+)를 누르면 묻고, 만들면 새 방으로 옮겨 이어서 꾸민다.
  const [addCellAt, setAddCellAt] = useState<RoomCell | null>(null);
  // 방 추가를 열 때까지 PixelScreen 에 넘기지 않는다(아래 onAddCell 주석 참고)
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const handleAskAddCell = useCallback(
    (at: RoomCell) => {
      if (!childId || blockedByEdit()) return;
      // 보석이 모자라면 충전 안내부터
      if (coins < ROOM_PRICE) {
        setShortage({ total: ROOM_PRICE, coins });
        return;
      }
      setAddCellAt(at);
    },
    [childId, blockedByEdit, coins],
  );
  const handleAddCell = useCallback(async () => {
    const at = addCellAt;
    if (!childId || !at) return;
    setCellBusy(true);
    try {
      const res = await fetch(`/api/rooms/${childId}/cells`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...realtimeHeaders() },
        body: JSON.stringify({ cellX: at.x, cellY: at.y }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        alert(data.message || '방을 추가하지 못했어요.');
        // 다른 기기에서 보석을 써서 모자랐을 수 있다 — 잔액을 다시 받는다
        reloadInventory();
        return;
      }
      if (typeof data.coins === 'number') setCoins(data.coins);
      const loaded = applyRoom(data);
      if (editingRef.current) setEditSnapshot(loaded);
      setFocusPlacementId(null);
    } finally {
      setCellBusy(false);
      setAddCellAt(null);
    }
  }, [childId, addCellAt, applyRoom, reloadInventory]);

  // 저장 — 방 전체를 한 번에 덮어쓴다. 가구 하나씩 보내면 겹침 검사를 매번 전체로
  // 다시 해야 하고, 공동 양육자가 동시에 편집할 때 깨진다.
  // 저장하고도 꾸미기에 머무르니, 저장 버튼에 잠깐 '저장됨'을 띄워 저장된 걸 알린다
  const [savedFlash, setSavedFlash] = useState(false);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flashSaved = useCallback(() => {
    setSavedFlash(true);
    if (savedTimer.current) clearTimeout(savedTimer.current);
    savedTimer.current = setTimeout(() => setSavedFlash(false), 1500);
  }, []);

  const saveRoom = useCallback(async () => {
    if (!childId) {
      // 데모(비로그인)는 브라우저 저장만 쓴다
      persistRoom(placements, slots);
      setEditSnapshot({ placements, slots });
      flashSaved();
      return;
    }
    const res = await fetch(`/api/rooms/${childId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...realtimeHeaders() },
      body: JSON.stringify({
        cellX: cell.x,
        cellY: cell.y,
        version,
        wallpaperItemId: slots.wallpaper?.id ?? null,
        flooringItemId: slots.flooring?.id ?? null,
        // 배열 순서가 곧 겹침 순서다. 다시 불러올 때 이 순서로 정렬한다.
        placements: placements.map((p, i) => ({
          itemId: p.itemId,
          // 서버는 1px(1/16칸) 단위만 받는다. 예전 화면에서 옮긴 소수 좌표가 남아 있어도 저장되게 반올림한다.
          tileX: Math.round(p.tileX * TILE) / TILE,
          tileY: Math.round(p.tileY * TILE) / TILE,
          flipX: p.flipX,
          facing: facingOf(p),
          scale: p.scale ?? 1,
          zOffset: i,
        })),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      alert(data.message || '저장에 실패했습니다.');
      return;
    }
    setVersion(data.version ?? version + 1);
    // 저장해도 꾸미기는 이어 간다 — 지금 방이 새 기준(되돌리기·구매 계산의 출발점)이 된다
    if (onMain) persistRoom(placements, slots);
    setEditSnapshot({ placements, slots });
    clearEditDraft();
    pendingRoomRef.current = null;
    flashSaved();
    setCells((prev) =>
      prev.map((c) =>
        c.cellX === cell.x && c.cellY === cell.y
          ? { ...c, wallpaper: slots.wallpaper, flooring: slots.flooring, placements }
          : c,
      ),
    );
  }, [childId, version, slots, placements, cell, onMain, flashSaved]);

  const owned = useMemo(() => new Set(ownedItemIds), [ownedItemIds]);
  const toBuy = useMemo(
    () => (editing ? itemsToBuy({ placements, slots }, editSnapshot, catalog, owned) : []),
    [editing, placements, slots, editSnapshot, catalog, owned],
  );
  const totalPrice = toBuy.reduce((sum, i) => sum + i.priceCoins, 0);

  // 저장·구매하기 — 아직 안 산 유료 아이템이 있으면 한꺼번에 사고 나서 방을 저장한다.
  // 보석이 모자라면 사지 않고 얼마나 모자란지 띄운다(충전하기로 이어진다).
  const handleSaveEdit = useCallback(async () => {
    // 저장 버튼을 연달아 눌러 같은 내용을 두 번 보내는 걸 막는다
    if (saving) return;
    setSaving(true);
    try {
      if (childId) {
        // 꾸미는 사이 운영자가 가격을 바꿨을 수 있어 누르는 순간의 가격으로 계산한다
        const fresh = await refreshRoomItems();
        applyCatalog(fresh);
        const freshCatalog = fresh ? new Map(fresh.map((i) => [i.id, i])) : catalog;
        const buying = itemsToBuy({ placements, slots }, editSnapshot, freshCatalog, owned);
        if (buying.length) {
          const res = await fetch('/api/rooms/purchase', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ childId, itemIds: buying.map((i) => i.id) }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            if (typeof data.shortage === 'number') {
              setCoins(data.coins ?? coins);
              setShortage({ total: data.total, coins: data.coins ?? 0 });
            } else {
              alert(data.message || '구매에 실패했습니다.');
            }
            return;
          }
          setOwnedItemIds(data.ownedItemIds ?? []);
          setCoins(data.coins ?? 0);
          track('room_items_purchase', { items: buying.length, coins: data.spent ?? 0 });
        }
      }
      await saveRoom();
    } finally {
      setSaving(false);
    }
  }, [saving, childId, applyCatalog, catalog, placements, slots, editSnapshot, owned, coins, saveRoom]);

  // 충전하기(모자람 안내·편집 모드 왼쪽 위 보석) — 꾸미던 방을 맡겨 두고 보석함을 연다. 앱 결제는 화면을 떠나지 않아 그대로 이어지고,
  // 웹 결제(토스)에서 돌아오면 아래 복원이 편집 모드로 다시 연다.
  const handleChargeForPurchase = useCallback(() => {
    setShortage(null);
    if (childId && editSnapshot) {
      stashEditDraft({ childId, placements, slots, snapshot: editSnapshot, at: Date.now(), cell });
    }
    setDecorating(false);
    openGems();
  }, [childId, editSnapshot, placements, slots, openGems, cell]);

  // 이미지가 다 준비된 다음에 시트를 연다. 빈 칸이 먼저 보였다가 채워지지 않게.
  // 목록은 열 때마다 새로 받는다(가격이 바뀌었을 수 있다). 이미지는 처음 받은 것을 쓴다.
  const handlePickTab = useCallback(async (tab: CategoryTabId) => {
    setSheetCategory(tab);
    const [, fresh] = await Promise.all([loadRoomItems(), refreshRoomItems()]);
    applyCatalog(fresh);
    setDecorating(true);
  }, [applyCatalog]);

  // 시트에서 막 놓은 가구. 방에서 바로 선택된 상태로 보이게 넘긴다.
  const [focusPlacementId, setFocusPlacementId] = useState<string | null>(null);

  // 고른 가구를 방 가운데에 놓는다. 시트는 닫고 놓은 가구를 선택해 두므로 바로 끌어 옮기면 된다.
  const handlePick = useCallback((item: RoomItem) => {
    preloadSprites([item.imageUrl]);
    setDecorating(false);

    // 방·벽지·바닥·창문은 자리가 고정돼 있다. '놓는' 게 아니라 '바꾸는' 것이고
    // 각각 하나씩만 적용된다.
    const slot = SLOT_OF[item.category];
    if (slot) {
      setSlots((prev) => ({ ...prev, [slot]: { id: item.id, imageUrl: item.imageUrl, pixelArt: item.pixelArt ?? false } }));
      return;
    }

    const id = crypto.randomUUID();
    setFocusPlacementId(id);
    setPlacements((prev) => [
      ...prev,
      {
        id,
        itemId: item.id,
        name: item.name,
        spriteKey: item.spriteKey,
        imageUrl: item.imageUrl,
        category: item.category,
        // 벽에 거는 것(창문·액자)은 왼쪽 벽 가운데에, 나머지는 바닥 한가운데에 놓는다.
        // 창문이 바닥 한가운데 떨어지면 뭘 잘못한 줄 안다. 격자에 붙이는 건 방이 그릴 때 한다(PixelScreen).
        ...initialTile(item),
        tileW: item.tileW,
        tileH: item.tileH,
        flipX: false,
        facing: 'FRONT',
        affordances: item.affordances,
        dynamicSlot: item.dynamicSlot ?? null,
        surface: item.surface ?? null,
        sideImageUrl: item.sideImageUrl ?? null,
        sideTileW: item.sideTileW ?? null,
        sideTileH: item.sideTileH ?? null,
        backImageUrl: item.backImageUrl ?? null,
        ...pixelFields(item),
      },
    ]);
  }, []);

  // 옮긴 가구는 맨 위로 올린다 — 겹친 가구는 나중에 놓은(옮긴) 것이 위에 그려진다
  const handleMovePlacement = useCallback((id: string, tileX: number, tileY: number) => {
    setPlacements((prev) => {
      const moved = prev.find((p) => p.id === id);
      if (!moved) return prev;
      return [...prev.filter((p) => p.id !== id), { ...moved, tileX, tileY }];
    });
  }, []);

  /** 오른쪽 뒤집기 버튼 — 좌우 반전. 옆으로 놓았으면 오른쪽 ↔ 왼쪽을 보게 된다. 칸 수는 그대로다. */
  const handleFlipPlacement = useCallback((id: string) => {
    setPlacements((prev) => prev.map((p) => (p.id === id ? { ...p, flipX: !p.flipX } : p)));
  }, []);

  const handleRemovePlacement = useCallback((id: string) => {
    setPlacements((prev) => prev.filter((p) => p.id !== id));
    setRemoveTarget(null);
  }, []);

  // 방 바탕색은 문서 바탕에 칠한다. 이 화면 div 에 칠하면 방 캔버스 밑에 화면 전체 크기 레이어가 하나 더 생겨
  // 아이패드의 그래픽 메모리를 13MB 넘게 더 쓴다(문서 바탕은 어차피 있는 레이어다). 다른 화면으로 가면 되돌린다.
  useEffect(() => {
    const targets = [document.documentElement, document.body];
    const before = targets.map((el) => el.style.backgroundColor);
    for (const el of targets) el.style.backgroundColor = '#EEF0F1';
    return () => targets.forEach((el, i) => (el.style.backgroundColor = before[i]));
  }, []);

  return (
    // 폰트는 여기 한 곳에서만 정한다. 바텀시트도 이 안에 있어 전부 물려받는다.
    <div
      className="relative h-full overflow-hidden select-none"
      style={{ fontFamily: 'Galmuri11Fig, Galmuri11, monospace' }}
    >
      <PixelScreen
        // 아이들은 메인 방에서 지낸다 — 다른 방을 꾸미는 동안에도 메인 방에 그대로 보인다
        kids={roomKids}
        wallpaperUrl={slots.wallpaper?.imageUrl ?? null}
        flooringUrl={slots.flooring?.imageUrl ?? null}
        wallpaperPixelArt={slots.wallpaper?.pixelArt ?? false}
        flooringPixelArt={slots.flooring?.pixelArt ?? false}
        placements={placements}
        cells={cells}
        activeCell={cell}
        onSelectCell={editing ? handleSelectCell : undefined}
        // 방 추가는 일정을 보고 연다 — 그때 아래 두 줄의 주석을 푼다(빈 자리·보석 값이 그려지고 누르면 방이 붙는다)
        // onAddCell={isAuthenticated ? handleAskAddCell : undefined}
        // addCellPrice={ROOM_PRICE}
        editing={editing}
        onMovePlacement={handleMovePlacement}
        onFlipPlacement={handleFlipPlacement}
        onRemovePlacement={handleRemovePlacement}
        onLongPressPlacement={setRemoveTarget}
        focusId={focusPlacementId}
        onPet={handlePet}
        reaction={reaction}
        windowSky={windowSky}
        covered={covered}
      />

      {/* 가려진 동안은 화면에서 뺀다. contents 라 평소에는 감싼 div 가 없는 것처럼 자리 잡는다. */}
      <div className={covered ? 'hidden' : 'contents'}>
      {editing ? (
        <EditChrome
          onClose={handleExitEdit}
          onSave={handleSaveEdit}
          saving={saving}
          saved={savedFlash}
          activeTab={sheetCategory}
          onPickTab={handlePickTab}
          onCollapse={() => setDecorating(false)}
          totalPrice={totalPrice}
          onRestore={handleRestoreEdit}
          onMakeMain={onMain ? undefined : handleMakeMain}
          coins={coins}
          onOpenGems={handleChargeForPurchase}
        />
      ) : (
        <RoomChrome
          kids={{
            current: toGroup(currentGroup),
            groups: twinGroups.map(toGroup),
            ageParts: [`D+${age.days}`, `${age.months}개월 ${age.extraDays}일`],
            onSelect: handleSelectKids,
            onTap: isAuthenticated ? undefined : goLogin,
          }}
          gems={coins}
          stats={stats}
          sleepPending={!isDemo && lastRecords?.canEndSleep === true}
          menu={menu ?? []}
          onAction={handleAction}
          onDecorate={handleDecorate}
          onOpenMenu={() => setMenuOpen(true)}
          onOpenGems={openGems}
          toast={toast}
          showTabBar={!myPageOpen && !charging}
        />
      )}
      </div>

      {/* 광고 — 앱은 네이티브 AdMob 이 이 자리를 덮고, 웹은 카카오 애드핏이 들어온다 */}

      <DecorateSheet
        open={decorating && !charging}
        onClose={() => setDecorating(false)}
        onPick={handlePick}
        category={sheetCategory ?? 'wallpaper'}
        onChangeCategory={setSheetCategory}
        ownedItemIds={ownedItemIds}
        coins={coins}
      />

      <MenuSheet
        open={menuOpen && !editing && !charging}
        onClose={() => setMenuOpen(false)}
        menu={menu ?? []}
        onChangeMenu={handleChangeMenu}
      />

      <MyPage
        open={myPageOpen && !charging}
        onClose={() => closePanel('my')}
        onOpenGems={openGemsFromSettings}
      />

      <GemStore
        open={charging}
        onClose={() => closePanel('gems')}
        showBackButton={gemsOpenedFromSettings}
        coins={coins}
        childId={childId}
        onCharged={reloadInventory}
      />

      <ConfirmModal
        open={shortage !== null}
        showThumbnail={false}
        title={`보석이 ${shortage ? shortage.total - shortage.coins : 0}개 모자라요`}
        description={`구매에 보석 ${shortage?.total ?? 0}개가 필요한데\n지금 ${shortage?.coins ?? 0}개를 갖고 있어요.\n충전하고 돌아오면 바로 구매할 수 있어요.`}
        confirmLabel="충전하기"
        onCancel={() => setShortage(null)}
        onConfirm={handleChargeForPurchase}
      />

      <ConfirmModal
        open={confirmDiscard}
        showThumbnail={false}
        title="저장하지 않고 나갈까요?"
        description="꾸민 내용은 저장하기를 눌러야 남습니다."
        confirmLabel="나가기"
        onCancel={() => setConfirmDiscard(false)}
        onConfirm={discardEdit}
      />

      <ConfirmModal
        open={addCellAt !== null}
        showThumbnail={false}
        title="방을 추가할까요?"
        description={
          <span className="inline-flex items-center gap-[4px] align-middle">
            <GemIcon size={16} />
            <span className="text-[#121212] tabular-nums">보석 {ROOM_PRICE}개</span>로 방을 추가해요.
          </span>
        }
        confirmLabel="추가하기"
        busy={cellBusy}
        onCancel={() => setAddCellAt(null)}
        onConfirm={handleAddCell}
      />

      <RemoveSheet
        target={removeTarget}
        onClose={() => setRemoveTarget(null)}
        onRemove={handleRemovePlacement}
      />

      {/* 로그인했지만 아이가 없을 때 기록 버튼을 누르면 저장할 곳이 없어 안내만 한다. */}
      <BottomSheet
        open={openAction !== null && !childId}
        onClose={() => setOpenAction(null)}
        variant="sheet"
        ariaLabel={openAction ? ACTION_LABEL[openAction] : undefined}
        surfaceClassName="bg-[#FDFDFE] rounded-t-[16px]"
      >
        <div className="px-5 pt-4 pb-[max(var(--safe-area-bottom),20px)]">
          <h2 className="text-[16px] text-[#121212]">{openAction && ACTION_LABEL[openAction]}</h2>
          <p className="text-[14px] text-[#808991] mt-2 leading-[1.4]">
            아이를 등록하면 기록할 수 있습니다.
          </p>
          <button
            type="button"
            onClick={() => setOpenAction(null)}
            className="mt-5 w-full h-[52px] rounded-[4px] border border-[#121212] bg-[#EEF0F1] text-[#121212] text-[16px] active:translate-y-px"
          >
            닫기
          </button>
        </div>
      </BottomSheet>
    </div>
  );
}
