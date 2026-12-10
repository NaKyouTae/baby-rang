"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, ChevronUp, GripVertical, Plus, Pencil, Trash2, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/PageHeader";
import RoomItemPreview from "./RoomItemPreview";
import { analyzeSprite } from "./isoPreview";
import { FOOT_PX, fitSprite } from "./fitSprite";

export type RoomItem = {
  id: string;
  spriteKey: string;
  name: string;
  category: string;
  surface: string;
  tileW: number;
  tileH: number;
  /** 아기가 이 아이템으로 할 수 있는 것. 비우면 앱이 분류로 짐작한다. */
  affordances?: string[];
  dynamicSlot: string | null;
  imageUrl: string | null;
  /**
   * 오른쪽을 보는 그림. 방이 쿼터뷰라 imageUrl(왼쪽)과 이 그림 두 방향만 쓴다 —
   * 있으면 앱 꾸미기에서 왼쪽 ↔ 오른쪽으로 돌려 놓을 수 있다. 예전 뒷모습(backImageUrl)은 더 쓰지 않는다.
   */
  sideImageUrl?: string | null;
  sideTileW?: number | null;
  sideTileH?: number | null;
  /**
   * 쿼터뷰 도트 그림(하보 방식) — 그림 1픽셀 = 방 1픽셀로 앱이 그대로 찍는다.
   * footW·footD 는 바닥 가구가 차지하는 쿼터뷰 칸, anchorX·anchorY 는 그림 안의 기준점(픽셀).
   * 그림은 scripts/iso-art 처럼 2:1 로 그리고, 가로·세로를 16 의 배수로 맞춘다(칸 수 = 픽셀 ÷ 16).
   */
  pixelArt?: boolean;
  footW?: number | null;
  footD?: number | null;
  anchorX?: number | null;
  anchorY?: number | null;
  priceCoins: number;
  isActive: boolean;
};

/** 분류 필터의 '전체'. 실제 분류값과 겹치지 않는 값이어야 한다. */
const ALL = "__ALL__";

/** 탭에 기억해 두는 분류·스크롤 위치 */
const FILTER_KEY = "room-items-filter";
const SCROLL_KEY = "room-items-scroll";

const CATEGORY: Record<string, string> = {
  BED: "침대",
  FURNITURE: "가구",
  DECOR: "소품",
  RUG: "러그",
  WINDOW: "창문",
  TOY: "장난감",
  WALLPAPER: "벽지",
  FLOORING: "바닥재",
};

const SURFACE: Record<string, string> = {
  FLOOR: "바닥",
  WALL: "벽",
  ON_TOP: "가구 위",
};

/** 분류마다 정해진 생성 위치. 분류를 고르면 이 값으로 맞춘다(관리자가 따로 고르지 않는다). */
const SURFACE_OF: Record<string, string> = {
  BED: "FLOOR",
  FURNITURE: "FLOOR",
  RUG: "FLOOR",
  TOY: "FLOOR",
  WINDOW: "WALL",
  WALLPAPER: "WALL",
  FLOORING: "FLOOR",
  DECOR: "FLOOR",
};

/** 쓰임새 — 홈 아기가 방에 놓인 아이템에 맞춰 행동을 고르는 데 쓴다 */
const AFFORDANCE: Record<string, string> = {
  HOLD: "붙잡고 서기",
  SOFT_FLOOR: "푹신한 바닥",
  PLAY: "앉아서 놀기",
  BALL: "공",
  PUSH_WALKER: "보행기",
  SLEEP: "침대에서 자기",
  SEAT: "앉기(의자·소파)",
  SLIDE: "미끄럼틀 타기",
};
/** 비워 뒀을 때 앱이 분류로 짐작하는 쓰임새 — 폼에 안내로 보여준다 */
const DEFAULT_AFFORDANCE: Record<string, string[]> = {
  FURNITURE: ["HOLD"],
  BED: ["HOLD", "SLEEP"],
  RUG: ["SOFT_FLOOR"],
  TOY: ["PLAY"],
};

const DYNAMIC: Record<string, string> = {
  WEATHER: "날씨(창문)",
};

/**
 * 올린 파일 이름에서 스프라이트 키를 만든다.
 * 코드가 그림을 찾는 이름이라 영문·숫자·밑줄만 남긴다. (crib_wood.png → crib_wood)
 */
function keyFromFileName(fileName: string) {
  return fileName
    .replace(/\.[^.]+$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/** 그림 없이 등록하는 경우(코드로 그리는 가구)에 쓸 키. */
/**
 * 분류마다 처음 잡는 바닥 칸(가로 × 세로). 그림은 이 칸에 맞는 크기로 줄여 올린다 — 칸을 바꾸면 다시 맞춘다.
 * 실제 크기 기준: 바닥 한 칸 한 변 약 50cm. 아기 침대 3×2, 서랍장 2×1, 의자·장난감 1×1.
 */
const DEFAULT_FOOT: Record<string, [number, number]> = {
  BED: [3, 2],
  FURNITURE: [2, 1],
  RUG: [3, 2],
  TOY: [1, 1],
  DECOR: [1, 1],
};
/** 벽에 거는 것(창문·액자)의 그림 폭 — 벽 2칸(칸당 32) + 앞으로 튀어나온 두께 */
const WALL_PX = 96;

function fallbackKey(category: string) {
  return `${category.toLowerCase()}_${Math.random().toString(36).slice(2, 8)}`;
}

const empty = {
  spriteKey: "",
  name: "",
  category: "FURNITURE",
  surface: "FLOOR",
  tileW: 1,
  tileH: 1,
  affordances: [] as string[],
  dynamicSlot: "",
  imageUrl: "",
  sideImageUrl: "",
  /** 0 이면 정하지 않음 — 앱이 왼쪽 칸 수를 그대로 쓴다 */
  sideTileW: 0,
  sideTileH: 0,
  /** 바닥 가구가 차지하는 쿼터뷰 칸(가로 = 오른쪽 벽 방향, 세로 = 왼쪽 벽 방향). 그림을 올리면 윤곽에서 읽어 채우고, 직접 바꿀 수 있다. */
  footW: 1,
  footD: 1,
  /** 새로 올리는 그림은 모두 도트 그림이다. 예전 그림(false)은 앱에 보이지 않는다 — 도트 그림을 올리면 true 가 된다. */
  pixelArt: true,
  priceCoins: 0,
  isActive: true,
};

type Form = typeof empty;

export default function RoomItemsClient({ initial }: { initial: RoomItem[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<RoomItem | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<Form>(empty);
  // 쓰임새가 생기기 전에 열어 둔 폼(핫 리로드로 남은 상태)이나 예전 서버 응답에는 이 값이 없다
  const affordances = form.affordances ?? [];
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [filter, setFilterState] = useState<string>(ALL);
  const setFilter = (id: string) => {
    setFilterState(id);
    try {
      sessionStorage.setItem(FILTER_KEY, id);
    } catch {}
  };

  // 스프라이트 PNG 업로드. 배너와 같은 저장소(Supabase Storage)를 쓰고
  // 돌려받은 주소를 imageUrl 에 넣는다 — 바이너리는 DB 에 넣지 않는다.
  // view 가 right 면 오른쪽 그림으로 올린다(스프라이트 키는 왼쪽 그림으로만 정한다)
  // 올린 원본 — 바닥 칸을 바꾸면 이걸로 다시 줄여 올린다(이미 줄인 그림을 또 줄이면 도트가 뭉개진다)
  const originals = useRef<{ left: File | null; right: File | null }>({ left: null, right: null });

  const uploadSprite = async (
    file: File,
    view: "left" | "right" = "left",
    foot: [number, number] = [form.footW, form.footD],
  ) => {
    // 그림 크기는 아무거나 받는다. 앱은 그림 픽셀 그대로 찍으므로, 가구·창문은 바닥 칸(벽은 벽 폭)에 맞는 크기로 줄여 올린다.
    // 벽지·바닥은 무늬 한 벌이라 그대로 올린다.
    const surfaceFill = form.category === "WALLPAPER" || form.category === "FLOORING";
    const onWall = form.surface === "WALL" || form.category === "WINDOW";
    originals.current[view] = file;
    setUploading(true);
    try {
      const fitted = surfaceFill ? null : await fitSprite(file, onWall ? WALL_PX : (foot[0] + foot[1]) * FOOT_PX);
      const body = fitted ? new File([fitted.blob], file.name.replace(/\.[^.]+$/, "") + ".png", { type: "image/png" }) : file;
      const fd = new FormData();
      fd.append("file", body);
      const res = await fetch("/api/room-items/upload", { method: "POST", body: fd });
      const data = await res.json().catch(() => ({}));
      // 서버가 거절한 이유(크기 초과 등)를 그대로 보여 준다
      if (!res.ok) throw new Error(data.message || "업로드에 실패했습니다.");
      if (view === "right") {
        setForm((prev) => ({ ...prev, sideImageUrl: data.url }));
        return;
      }
      const derived = keyFromFileName(file.name);
      // 칸 수는 그림 크기로 정해진다(저장할 때 기준점·발자국과 함께 다시 읽는다)
      const local = URL.createObjectURL(body);
      const geo = await analyzeSprite(local, form.surface);
      URL.revokeObjectURL(local);
      setForm((prev) => ({
        ...prev,
        imageUrl: data.url,
        pixelArt: true,
        ...(geo && { tileW: geo.tileW, tileH: geo.tileH }),
        // 바닥 칸은 고른 값 그대로 둔다 — 그림을 그 칸에 맞춰 줄였다
        // 키는 등록 시점에만 정한다. 수정 중에 바뀌면 이미 배치된 방이 그림을 못 찾는다.
        spriteKey: editing ? prev.spriteKey : derived || prev.spriteKey || fallbackKey(prev.category),
        // 이름이 비어 있으면 파일 이름으로 채운다(회색 벽지.png → 회색 벽지) — 따로 입력하지 않아도 되게
        name: prev.name || file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim(),
      }));
    } catch (err: any) {
      alert(err.message || "업로드에 실패했습니다.");
    } finally {
      setUploading(false);
    }
  };

  const set = <K extends keyof Form>(key: K, value: Form[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  // 바닥 칸을 바꾸면 이번에 올린 원본을 그 칸 크기로 다시 줄여 올린다(잠깐 멈춘 뒤 한 번)
  const footKey = `${form.footW}x${form.footD}`;
  const lastFoot = useRef(footKey);
  useEffect(() => {
    if (footKey === lastFoot.current) return;
    lastFoot.current = footKey;
    const { left, right } = originals.current;
    if (!left && !right) return;
    const t = setTimeout(() => {
      if (left) void uploadSprite(left, "left", [form.footW, form.footD]);
      if (right) void uploadSprite(right, "right", [form.footW, form.footD]);
    }, 500);
    return () => clearTimeout(t);
    // uploadSprite 는 렌더마다 새로 만들어진다 — 칸이 바뀔 때만 돈다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [footKey]);

  const startCreate = () => {
    originals.current = { left: null, right: null };
    setForm({ ...empty, footW: DEFAULT_FOOT[empty.category]?.[0] ?? 1, footD: DEFAULT_FOOT[empty.category]?.[1] ?? 1 });
    setEditing(null);
    setCreating(true);
  };

  const startEdit = (item: RoomItem) => {
    originals.current = { left: null, right: null };
    setForm({
      spriteKey: item.spriteKey,
      name: item.name,
      category: item.category,
      // 예전에 분류와 다른 위치로 저장된 것도 열면 분류에 맞춘다(저장하면 고쳐진다)
      surface: SURFACE_OF[item.category] ?? item.surface,
      tileW: item.tileW,
      tileH: item.tileH,
      affordances: item.affordances ?? [],
      dynamicSlot: item.dynamicSlot ?? "",
      imageUrl: item.imageUrl ?? "",
      sideImageUrl: item.sideImageUrl ?? "",
      sideTileW: item.sideTileW ?? 0,
      sideTileH: item.sideTileH ?? 0,
      footW: item.footW ?? 1,
      footD: item.footD ?? 1,
      pixelArt: item.pixelArt ?? false,
      priceCoins: item.priceCoins,
      isActive: item.isActive,
    });
    setCreating(false);
    setEditing(item);
  };

  const close = () => {
    setEditing(null);
    setCreating(false);
  };

  const save = async () => {
    setBusy(true);
    try {
      // 칸 수·기준점은 그림에서 읽는다(분류·붙는 면을 바꿨을 수도 있어 저장할 때마다). 바닥 칸은 폼에 적힌 값을 쓴다.
      const surfaceFill = form.category === "WALLPAPER" || form.category === "FLOORING";
      const geo = form.pixelArt && form.imageUrl && !surfaceFill ? await analyzeSprite(form.imageUrl, form.surface) : null;
      const body = {
        ...form,
        dynamicSlot: form.dynamicSlot || null,
        sideImageUrl: form.sideImageUrl || null,
        sideTileW: form.sideImageUrl && form.sideTileW > 0 ? form.sideTileW : null,
        sideTileH: form.sideImageUrl && form.sideTileH > 0 ? form.sideTileH : null,
        ...(geo && {
          tileW: geo.tileW,
          tileH: geo.tileH,
          anchorX: geo.anchorX,
          anchorY: geo.anchorY,
          // 벽에 거는 것은 바닥 칸이 없다
          footW: geo.footW == null ? null : form.footW,
          footD: geo.footD == null ? null : form.footD,
        }),
        // 그림 없이 등록하면(코드로 그리는 가구) 키를 만들어 준다
        spriteKey: form.spriteKey || fallbackKey(form.category),
      };
      const res = editing
        ? await fetch(`/api/room-items/${editing.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          })
        : await fetch(`/api/room-items`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        alert(err.message || "저장에 실패했습니다.");
        return;
      }
      close();
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  // 누군가 쓰고 있는 아이템은 서버가 삭제를 거부한다. 숨기는 쪽을 먼저 안내한다.
  const remove = async (item: RoomItem) => {
    if (
      !confirm(
        `'${item.name}' 을 삭제할까요?\n\n방에 놓였거나 구매된 아이템은 삭제할 수 없습니다. 노출만 막으려면 삭제 대신 '노출'을 끄세요.`,
      )
    )
      return;
    const res = await fetch(`/api/room-items/${item.id}`, { method: "DELETE" });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      alert(err.message || "삭제에 실패했습니다.");
      return;
    }
    router.refresh();
  };

  // 액션(쓰임새)만 보고 고치는 모달. 카드의 액션 뱃지를 누르면 열린다.
  const [actionItem, setActionItem] = useState<RoomItem | null>(null);
  const [actionDraft, setActionDraft] = useState<string[]>([]);
  const [actionBusy, setActionBusy] = useState(false);

  const openActions = (item: RoomItem) => {
    setActionItem(item);
    setActionDraft(item.affordances ?? []);
  };

  const toggleAction = (value: string) =>
    setActionDraft((prev) => (prev.includes(value) ? prev.filter((x) => x !== value) : [...prev, value]));

  // 액션만 보낸다. 다른 값은 서버가 그대로 둔다.
  const saveActions = async () => {
    if (!actionItem) return;
    setActionBusy(true);
    try {
      const res = await fetch(`/api/room-items/${actionItem.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ affordances: actionDraft }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        alert(err.message || "저장에 실패했습니다.");
        return;
      }
      setActionItem(null);
      router.refresh();
    } finally {
      setActionBusy(false);
    }
  };

  // 분류별 개수. 아이템이 하나도 없는 분류는 칩으로 띄우지 않는다 —
  // 눌러도 빈 목록만 나와서 고장처럼 보인다.
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const i of initial) map.set(i.category, (map.get(i.category) ?? 0) + 1);
    return map;
  }, [initial]);

  const chips = useMemo(
    () => [
      { id: ALL, label: "전체", count: initial.length },
      ...Object.entries(CATEGORY)
        .filter(([id]) => counts.has(id))
        .map(([id, label]) => ({ id, label, count: counts.get(id) ?? 0 })),
    ],
    [counts, initial.length],
  );

  // 고른 분류의 아이템이 전부 지워졌으면 '전체'로 되돌린다
  const activeFilter = chips.some((c) => c.id === filter) ? filter : ALL;

  // 순서를 바꾸면 서버가 새 목록을 내려 주기 전에 바로 그 순서로 보여 준다
  const [list, setList] = useState(initial);
  const [lastInitial, setLastInitial] = useState(initial);
  if (lastInitial !== initial) {
    setLastInitial(initial);
    setList(initial);
  }
  // 고른 분류와 보던 목록 위치를 탭에 기억해 둔다.
  // 저장 뒤 페이지가 통째로 다시 불러와져도(새 배포 감지 등) 그 분류·그 자리로 돌아온다.
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(FILTER_KEY);
      if (saved) setFilterState(saved);
      const y = Number(sessionStorage.getItem(SCROLL_KEY));
      // 분류를 되돌린 목록이 그려진 뒤에 스크롤한다
      if (y > 0) requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo(0, y)));
    } catch {}
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        try {
          sessionStorage.setItem(SCROLL_KEY, String(Math.round(window.scrollY)));
        } catch {}
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
    };
  }, []);

  const visible = activeFilter === ALL ? list : list.filter((i) => i.category === activeFilter);
  // 순서는 분류 안에서만 바꾼다 — 앱도 분류(탭)별로 보여 준다. 서버가 분류 순으로 내려 주므로 처음 나온 순서대로 묶는다.
  const groups = new Map<string, RoomItem[]>();
  for (const i of visible) groups.set(i.category, [...(groups.get(i.category) ?? []), i]);

  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [orderBusy, setOrderBusy] = useState(false);
  const dragItem = dragId ? list.find((i) => i.id === dragId) : null;

  const reorder = async (category: string, from: number, to: number) => {
    const group = list.filter((i) => i.category === category);
    if (orderBusy || from === to || to < 0 || to >= group.length) return;
    const next = [...group];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    const prev = list;
    // 다른 분류는 자리를 그대로 두고, 이 분류가 있던 자리에만 새 순서를 채운다
    let k = 0;
    setList(list.map((i) => (i.category === category ? next[k++] : i)));
    setOrderBusy(true);
    try {
      const res = await fetch("/api/room-items/reorder", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: next.map((i) => i.id) }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        alert(err.message || "순서 저장에 실패했습니다.");
        setList(prev);
        return;
      }
      router.refresh();
    } finally {
      setOrderBusy(false);
    }
  };

  // 노출 토글 — 목록에 먼저 반영하고, 저장이 실패하면 되돌린다
  const [activeBusy, setActiveBusy] = useState<Set<string>>(new Set());
  const toggleActive = async (item: RoomItem, isActive: boolean) => {
    const flip = (v: boolean) => setList((prev) => prev.map((i) => (i.id === item.id ? { ...i, isActive: v } : i)));
    flip(isActive);
    setActiveBusy((prev) => new Set(prev).add(item.id));
    try {
      const res = await fetch(`/api/room-items/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        alert(err.message || "저장에 실패했습니다.");
        flip(!isActive);
        return;
      }
      router.refresh();
    } finally {
      setActiveBusy((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
    }
  };

  const dialogOpen = creating || !!editing;
  const surfaceFill = form.category === "WALLPAPER" || form.category === "FLOORING";
  /** 바닥에 놓는 도트 가구 — 칸 입력이 차지하는 바닥 칸(footW·footD)을 정한다 */
  const floorItem = form.pixelArt && !surfaceFill && form.surface !== "WALL" && form.category !== "WINDOW";

  return (
    <div>
      <PageHeader
        title="방 꾸미기 아이템"
        description="아이 방에 놓을 수 있는 가구·소품을 등록합니다. 좌표가 아니라 '그게 무엇인가'만 다룹니다."
        actions={
          <Button onClick={startCreate} size="sm">
            <Plus className="h-4 w-4" />새 아이템
          </Button>
        }
      />

      {initial.length === 0 && (
        <Card className="p-8 text-center text-sm text-muted-foreground">
          등록된 아이템이 없습니다. 오른쪽 위에서 추가하세요.
        </Card>
      )}

      {initial.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-1.5">
          {chips.map((c) => {
            const on = c.id === activeFilter;
            return (
              <Button
                key={c.id}
                type="button"
                size="sm"
                variant={on ? "default" : "outline"}
                onClick={() => setFilter(c.id)}
              >
                {c.label}
                <span className={on ? "opacity-70" : "text-muted-foreground"}>{c.count}</span>
              </Button>
            );
          })}
        </div>
      )}

      {initial.length > 0 && visible.length === 0 && (
        <Card className="p-8 text-center text-sm text-muted-foreground">
          이 분류에 아이템이 없습니다.
        </Card>
      )}

      {/* 분류마다 앱 꾸미기 화면에 보이는 순서대로 늘어놓는다. 끌어 놓거나 화살표로 순서를 바꾸면 바로 저장된다. */}
      <div className="flex flex-col gap-4">
        {[...groups].map(([category, items]) => (
          <Card key={category} className="overflow-hidden p-0">
            <div className="flex items-center justify-between border-b bg-muted/50 px-3 py-2">
              <p className="text-sm font-semibold text-foreground">
                {CATEGORY[category] ?? category}
                <span className="ml-1.5 font-normal text-muted-foreground">{items.length}</span>
              </p>
              <p className="text-[11px] text-muted-foreground">끌어서 순서 변경 · 새 아이템은 맨 위</p>
            </div>
            <ul className="divide-y">
              {items.map((item, index) => {
                const droppable = !!dragItem && dragItem.category === category && dragItem.id !== item.id;
                const from = dragItem ? items.findIndex((i) => i.id === dragItem.id) : -1;
                return (
                  <li
                    key={item.id}
                    draggable={!orderBusy}
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = "move";
                      setDragId(item.id);
                    }}
                    onDragEnd={() => {
                      setDragId(null);
                      setOverId(null);
                    }}
                    onDragOver={(e) => {
                      if (!droppable) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      if (overId !== item.id) setOverId(item.id);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragId(null);
                      setOverId(null);
                      if (droppable) void reorder(category, from, index);
                    }}
                    // 놓을 자리 표시 — 위에서 끌어 내리면 그 행 아래로, 아래에서 끌어 올리면 그 행 위로 들어간다
                    className={`flex items-center gap-2 px-2 py-2 sm:gap-3 sm:px-3 ${
                      dragId === item.id ? "opacity-40" : ""
                    } ${
                      overId === item.id && droppable
                        ? from < index
                          ? "shadow-[inset_0_-2px_0_var(--color-primary)]"
                          : "shadow-[inset_0_2px_0_var(--color-primary)]"
                        : ""
                    } ${item.isActive ? "" : "bg-muted/30"}`}
                  >
                    <GripVertical
                      className="hidden h-4 w-4 shrink-0 cursor-grab text-muted-foreground active:cursor-grabbing sm:block"
                      aria-hidden
                    />
                    {/* 끌기가 안 되는 터치 화면에서도 바꿀 수 있게 한 칸씩 옮기는 버튼 */}
                    <div className="flex shrink-0 flex-col">
                      <button
                        type="button"
                        aria-label={`${item.name} 위로`}
                        disabled={orderBusy || index === 0}
                        onClick={() => reorder(category, index, index - 1)}
                        className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
                      >
                        <ChevronUp className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        aria-label={`${item.name} 아래로`}
                        disabled={orderBusy || index === items.length - 1}
                        onClick={() => reorder(category, index, index + 1)}
                        className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
                      >
                        <ChevronDown className="h-4 w-4" />
                      </button>
                    </div>
                    <span className="w-5 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{index + 1}</span>
                    <button
                      type="button"
                      onClick={() => startEdit(item)}
                      aria-label={`${item.name} 수정`}
                      className={`relative size-14 shrink-0 overflow-hidden rounded-md border bg-muted sm:size-16 ${
                        item.isActive ? "" : "opacity-60"
                      }`}
                    >
                      {item.imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={item.imageUrl}
                          alt=""
                          draggable={false}
                          className="absolute inset-0 size-full object-contain p-1"
                          style={{ imageRendering: "pixelated" }}
                        />
                      ) : (
                        <span className="text-[10px] text-muted-foreground">코드 생성</span>
                      )}
                    </button>

                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <div className="flex items-center gap-2">
                        <p className="truncate text-sm font-semibold text-foreground">{item.name}</p>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {item.priceCoins > 0 ? `${item.priceCoins}코인` : "무료"}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        <Badge variant="secondary" className="text-[10px]">
                          {SURFACE[item.surface] ?? item.surface}
                        </Badge>
                        {item.dynamicSlot && (
                          <Badge variant="secondary" className="text-[10px]">
                            {DYNAMIC[item.dynamicSlot] ?? item.dynamicSlot}
                          </Badge>
                        )}
                        {/* 방향별 그림 — 올린 방향은 진하게, 안 올린 방향은 점선으로. 벽지·바닥재는 돌리지 않아 뺀다. */}
                        {item.category !== "WALLPAPER" &&
                          item.category !== "FLOORING" &&
                          (
                            [
                              ["왼쪽", item.imageUrl],
                              ["오른쪽", item.sideImageUrl],
                            ] as const
                          ).map(([label, url]) => (
                            <Badge
                              key={label}
                              variant={url ? "default" : "outline"}
                              className={`text-[10px] ${url ? "" : "border-dashed text-muted-foreground"}`}
                              aria-label={`${label} 그림 ${url ? "있음" : "없음"}`}
                            >
                              {label}
                            </Badge>
                          ))}
                        {/* 액션 — 누르면 미리보기와 함께 액션만 고치는 모달이 열린다 */}
                        <button
                          type="button"
                          onClick={() => openActions(item)}
                          aria-label={`${item.name} 액션 보기`}
                          className="flex flex-wrap gap-1 rounded-md text-left outline-offset-2 hover:opacity-80"
                        >
                          {item.affordances?.length ? (
                            item.affordances.map((a) => (
                              <Badge key={a} variant="outline" className="text-[10px]">
                                {AFFORDANCE[a] ?? a}
                              </Badge>
                            ))
                          ) : (
                            <Badge variant="outline" className="border-dashed text-[10px] text-muted-foreground">
                              <Plus className="h-3 w-3" />
                              액션 설정
                            </Badge>
                          )}
                        </button>
                      </div>
                      <p className="hidden truncate font-mono text-[11px] text-muted-foreground/80 sm:block">
                        {item.spriteKey} · {item.tileW}×{item.tileH}칸
                        {item.sideImageUrl && ` · 오른쪽 ${item.sideTileW ?? item.tileW}×${item.sideTileH ?? item.tileH}칸`}
                      </p>
                      {!item.pixelArt && (
                        <p className="text-[11px] text-destructive">예전 그림 · 앱에 안 보임(도트 그림으로 교체 필요)</p>
                      )}
                    </div>

                    {/* 모바일은 아이콘만 보인다 */}
                    <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-1.5">
                      {/* 노출/숨김은 수정 창을 열지 않고 바로 바꾼다 */}
                      <div className="flex h-8 items-center gap-1.5 px-1 text-xs text-muted-foreground">
                        <span className="w-6 text-right" aria-hidden>{item.isActive ? "노출" : "숨김"}</span>
                        <Switch
                          checked={item.isActive}
                          disabled={activeBusy.has(item.id)}
                          onCheckedChange={(v) => toggleActive(item, v)}
                          aria-label={`${item.name} 노출`}
                        />
                      </div>
                      <Button variant="outline" size="sm" className="h-8 px-2 sm:px-3" aria-label="수정" onClick={() => startEdit(item)}>
                        <Pencil className="h-3 w-3" />
                        <span className="hidden sm:inline">수정</span>
                      </Button>
                      <Button variant="outline" size="sm" className="h-8 px-2 sm:px-3" aria-label="삭제" onClick={() => remove(item)}>
                        <Trash2 className="h-3 w-3" />
                        <span className="hidden sm:inline">삭제</span>
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </Card>
        ))}
      </div>

      <Dialog open={!!actionItem} onOpenChange={(v) => !v && !actionBusy && setActionItem(null)}>
        <DialogContent className="max-h-[90vh] grid-rows-[auto_minmax(0,1fr)_auto] gap-0 p-0 sm:max-w-md">
          <DialogHeader className="px-6 pt-6 pb-4">
            <DialogTitle>{actionItem?.name} 액션</DialogTitle>
            <DialogDescription>
              눌러서 켜고 끕니다. 켠 액션은 아래 미리보기의 아기가 바로 따라 합니다.
            </DialogDescription>
          </DialogHeader>
          {actionItem && (
            <div className="min-h-0 overflow-y-auto px-6 pb-4 space-y-3">
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="액션">
                {Object.entries(AFFORDANCE).map(([v, label]) => {
                  const on = actionDraft.includes(v);
                  return (
                    <Button
                      key={v}
                      type="button"
                      size="sm"
                      variant={on ? "default" : "outline"}
                      aria-pressed={on}
                      onClick={() => toggleAction(v)}
                    >
                      {label}
                    </Button>
                  );
                })}
              </div>
              {actionDraft.length === 0 && (
                <p className="text-[11px] text-muted-foreground">
                  {DEFAULT_AFFORDANCE[actionItem.category]
                    ? `비워 두면 분류에 따라 '${DEFAULT_AFFORDANCE[actionItem.category].map((a) => AFFORDANCE[a]).join("·")}'(으)로 씁니다.`
                    : "비워 두면 아기가 쓰지 않는 장식으로 둡니다."}
                </p>
              )}
              <RoomItemPreview
                category={actionItem.category}
                surface={actionItem.surface}
                imageUrl={actionItem.imageUrl ?? ""}
                sideImageUrl={actionItem.sideImageUrl ?? ""}
                affordances={actionDraft}
                pixelArt={actionItem.pixelArt ?? false}
                footW={actionItem.footW ?? undefined}
                footD={actionItem.footD ?? undefined}
              />
            </div>
          )}
          <DialogFooter className="flex-row items-center justify-end gap-2 border-t px-6 py-4 sm:space-x-0">
            <Button variant="outline" onClick={() => setActionItem(null)} disabled={actionBusy}>
              취소
            </Button>
            <Button onClick={saveActions} disabled={actionBusy}>
              저장
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialogOpen} onOpenChange={(v) => !v && close()}>
        {/* 본문만 스크롤하고 머리·버튼은 고정한다. 폼이 길어 저장하려고 끝까지 내리지 않게. */}
        <DialogContent className="max-h-[94vh] grid-rows-[auto_minmax(0,1fr)_auto] gap-0 p-0 sm:max-w-[980px]">
          <DialogHeader className="border-b px-5 pt-4 pb-3">
            <DialogTitle>{editing ? form.name || "아이템 수정" : "새 아이템"}</DialogTitle>
            {/* 한눈에 — 분류 · 생성 위치 · 가격 · 스프라이트 키 */}
            <DialogDescription className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>{CATEGORY[form.category] ?? form.category}</span>
              <span aria-hidden>·</span>
              <span>{SURFACE[form.surface] ?? form.surface}에 놓임</span>
              <span aria-hidden>·</span>
              <span>{form.priceCoins > 0 ? `${form.priceCoins}코인` : "무료"}</span>
              {form.spriteKey && (
                <>
                  <span aria-hidden>·</span>
                  <span className="font-mono">{form.spriteKey}</span>
                </>
              )}
            </DialogDescription>
          </DialogHeader>

          {/*
            한 화면에 다 보이게 세 칸으로 둔다(스크롤 없이) — 고르는 값은 모두 뱃지 한 번 누르기.
              왼쪽   앱 미리보기 — 고치는 대로 아기 방에서 어떻게 보이는지 바로 본다
              가운데 분류 · 그림
              오른쪽 이름·가격 · 아기 쓰임새 · 실시간 그림
            좁은 화면(노트북 세로가 짧은 창 등)에서만 본문이 스크롤된다.
          */}
          <div className="min-h-0 overflow-y-auto lg:grid lg:grid-cols-[280px_340px_minmax(0,1fr)] lg:grid-rows-[auto_1fr]">
            <aside className="space-y-2 border-b bg-muted/30 px-5 py-4 lg:row-span-2 lg:border-r lg:border-b-0">
              <RoomItemPreview
                category={form.category}
                surface={form.surface}
                imageUrl={form.imageUrl}
                sideImageUrl={form.sideImageUrl}
                affordances={affordances}
                pixelArt={form.pixelArt}
                footW={floorItem ? form.footW : undefined}
                footD={floorItem ? form.footD : undefined}
              />
            </aside>

            {/* 분류·정보는 같은 줄(높이가 맞는다), 그 아래 그림 · 쓰임새 */}
              <Section className="border-b lg:border-r" title="분류" aside={`생성 위치 · ${SURFACE[form.surface] ?? form.surface}`}>
                <ChipGroup
                  label="분류"
                  cols={4}
                  options={CATEGORY}
                  isOn={(v) => form.category === v}
                  onPick={(v) => {
                    // 바닥 칸은 분류의 기본값으로(이미 올린 그림이 있으면 아래 효과가 그 칸에 맞춰 다시 줄인다)
                    const [footW, footD] = DEFAULT_FOOT[v] ?? [form.footW, form.footD];
                    setForm((prev) => ({ ...prev, category: v, surface: SURFACE_OF[v], footW, footD }));
                  }}
                />
              </Section>

              <Section className="border-b" title="정보">
                <div className="grid grid-cols-[minmax(0,1fr)_96px] gap-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="name">이름</Label>
                    <Input
                      id="name"
                      value={form.name}
                      onChange={(e) => set("name", e.target.value)}
                      placeholder="아기침대"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="priceCoins">가격(코인)</Label>
                    <Input
                      id="priceCoins"
                      type="number"
                      min={0}
                      value={form.priceCoins}
                      onChange={(e) => set("priceCoins", Math.max(0, Number(e.target.value) || 0))}
                    />
                  </div>
                </div>
              </Section>

              <Section
                className="border-b lg:border-r lg:border-b-0"
                title="그림"
                aside={surfaceFill ? "벽·바닥에 무늬로 깔립니다" : "오른쪽을 비우면 왼쪽 그림을 뒤집어 씁니다"}
              >
                <div className={`grid gap-3 ${surfaceFill ? "grid-cols-[140px]" : "grid-cols-[140px_140px]"}`}>
                  <ViewSlot
                    label={surfaceFill ? "무늬" : "왼쪽을 보는 그림"}
                    url={form.imageUrl}
                    empty="그림 올리기"
                    uploading={uploading}
                    onUpload={(f) => uploadSprite(f)}
                    onClear={() => set("imageUrl", "")}
                    // 바닥 가구는 차지하는 바닥 칸을 정한다 — 바꾸면 올린 그림을 그 칸 크기로 다시 줄인다
                    {...(floorItem
                      ? {
                          w: form.footW,
                          h: form.footD,
                          onW: (v: number) => set("footW", v),
                          onH: (v: number) => set("footD", v),
                          caption: "차지하는 바닥 칸",
                        }
                      : { w: form.tileW, h: form.tileH, onW: (v: number) => set("tileW", v), onH: (v: number) => set("tileH", v) })}
                  />
                  {/* 벽지·바닥재는 방향이 없어 그림 하나만 받는다 */}
                  {!surfaceFill && (
                    <ViewSlot
                      label="오른쪽을 보는 그림"
                      url={form.sideImageUrl}
                      empty="선택 · 비워도 됨"
                      uploading={uploading}
                      onUpload={(f) => uploadSprite(f, "right")}
                      onClear={() => set("sideImageUrl", "")}
                      // 0 이면 비워 두고, 왼쪽 칸 수를 흐리게 보여 준다
                      w={form.sideTileW || ""}
                      h={form.sideTileH || ""}
                      placeholderW={form.tileW}
                      placeholderH={form.tileH}
                      // 비우면 0 — 왼쪽 칸 수를 그대로 쓴다
                      allowEmpty
                      onW={(v) => set("sideTileW", v)}
                      onH={(v) => set("sideTileH", v)}
                    />
                  )}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  칸 수·기준점은 그림을 올리면 자동으로 정해집니다.
                  {!editing && " 스프라이트 키는 파일 이름에서 만들어져요(crib_wood.png → crib_wood) — 영문 파일 이름으로 올려 주세요."}
                </p>
                {!form.pixelArt && (
                  <p className="rounded-md border border-destructive/40 p-3 text-[12px] text-destructive">
                    예전 방식 그림이라 앱에 보이지 않습니다. 도트 그림을 다시 올리면 놓여 있던 방에도 그대로 나타납니다.
                  </p>
                )}
              </Section>

            <div className="min-w-0 divide-y">

              {/* 쓰임새를 고르면 왼쪽 미리보기에서 아기가 어떻게 쓰는지 바로 본다 */}
              <Section title="아기 쓰임새" aside="여러 개 고를 수 있어요">
                <ChipGroup
                  label="아기 쓰임새"
                  multi
                  options={AFFORDANCE}
                  isOn={(v) => affordances.includes(v)}
                  onPick={(v) =>
                    set(
                      "affordances",
                      affordances.includes(v) ? affordances.filter((a) => a !== v) : [...affordances, v],
                    )
                  }
                />
                {affordances.length === 0 && (
                  <p className="text-[11px] text-muted-foreground">
                    {DEFAULT_AFFORDANCE[form.category]
                      ? `비워 두면 분류에 따라 '${DEFAULT_AFFORDANCE[form.category].map((a) => AFFORDANCE[a]).join("·")}'(으)로 씁니다.`
                      : "비워 두면 아기가 쓰지 않는 장식으로 둡니다."}
                  </p>
                )}
              </Section>

              <Section title="실시간 그림" aside="그림 일부를 지금 데이터로 바꿔 그립니다">
                <ChipGroup
                  label="실시간 그림"
                  options={{ "": "없음", ...DYNAMIC }}
                  isOn={(v) => form.dynamicSlot === v}
                  onPick={(v) => set("dynamicSlot", v)}
                />
              </Section>
            </div>
          </div>

          <DialogFooter className="flex-row flex-wrap items-center justify-end gap-2 border-t px-5 py-3 sm:space-x-0">
            <div className="mr-auto flex items-center gap-2">
              <Switch id="isActive" checked={form.isActive} onCheckedChange={(v: boolean) => set("isActive", v)} />
              <Label htmlFor="isActive" className="text-sm">
                {form.isActive ? "앱에 노출" : "숨김"}
              </Label>
              {!form.name && <span className="ml-2 text-[11px] text-muted-foreground">이름을 입력해야 저장할 수 있습니다.</span>}
            </div>
            <Button variant="outline" onClick={close} disabled={busy}>
              취소
            </Button>
            <Button onClick={save} disabled={busy || !form.name}>
              저장
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** 수정 창의 한 구역 — 제목(오른쪽에 짧은 안내)과 내용 */
function Section({
  title,
  aside,
  className = "",
  children,
}: {
  title: string;
  aside?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section className={`min-w-0 space-y-2.5 px-5 py-4 ${className}`}>
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-semibold">{title}</h3>
        {aside && <span className="text-right text-[11px] text-muted-foreground">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

/** 누르는 뱃지 묶음 — 하나만(분류·실시간 그림) 또는 여러 개(쓰임새) 고른다 */
function ChipGroup({
  label,
  options,
  isOn,
  onPick,
  multi = false,
  cols,
}: {
  label: string;
  options: Record<string, string>;
  isOn: (value: string) => boolean;
  onPick: (value: string) => void;
  multi?: boolean;
  /** 칸을 나눠 고르게 늘어놓는다(분류 — 4개씩 두 줄). 없으면 내용 길이대로 흘린다. */
  cols?: number;
}) {
  return (
    <div
      className={cols ? "grid gap-1.5" : "flex flex-wrap gap-1.5"}
      style={cols ? { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` } : undefined}
      role={multi ? "group" : "radiogroup"}
      aria-label={label}
    >
      {Object.entries(options).map(([v, text]) => {
        const on = isOn(v);
        return (
          <button
            key={v || "none"}
            type="button"
            role={multi ? "checkbox" : "radio"}
            aria-checked={on}
            onClick={() => onPick(v)}
            className={`rounded-full font-medium ring-1 transition-colors h-8 text-xs ${cols ? "px-1" : "px-3.5"} ${
              on ? "bg-primary text-primary-foreground ring-primary" : "bg-background text-foreground ring-border hover:bg-muted"
            }`}
          >
            {text}
          </button>
        );
      })}
    </div>
  );
}

/**
 * 아이템 한 방향(왼쪽·오른쪽)의 그림과 칸 수. 사각형을 누르면 PNG 를 올리고, 아래에 가로·세로 칸을 둔다.
 */
function ViewSlot({
  label,
  url,
  empty,
  uploading,
  onUpload,
  onClear,
  w,
  h,
  placeholderW,
  placeholderH,
  caption,
  allowEmpty = false,
  onW,
  onH,
}: {
  label: string;
  url: string | null | undefined;
  empty: string;
  uploading: boolean;
  onUpload: (file: File) => void;
  onClear: () => void;
  w: number | "";
  h: number | "";
  placeholderW?: number;
  placeholderH?: number;
  /** 칸 입력 아래 설명 */
  caption?: string;
  /** 비워 둘 수 있는 칸(비우면 0 을 넘긴다). 아니면 비운 채 나가면 원래 값으로 돌아간다. */
  allowEmpty?: boolean;
  onW: (v: number) => void;
  onH: (v: number) => void;
}) {
  return (
    <div className="min-w-0 space-y-1.5">
      <p className="text-xs font-medium">{label}</p>
      <div className="relative aspect-square w-full">
        <label
          className={`flex h-full w-full cursor-pointer items-center justify-center overflow-hidden rounded-lg ring-1 ring-border bg-muted hover:ring-primary ${uploading ? "pointer-events-none opacity-60" : ""}`}
          aria-label={`${label} 그림 올리기`}
        >
          {url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={url} alt="" className="max-h-full max-w-full" style={{ imageRendering: "pixelated" }} />
          ) : (
            <span className="flex flex-col items-center gap-1 text-[10px] text-muted-foreground">
              <Upload className="h-4 w-4" />
              {uploading ? "업로드 중" : empty}
            </span>
          )}
          <input
            type="file"
            accept="image/png,image/webp"
            className="hidden"
            disabled={uploading}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onUpload(f);
              e.target.value = "";
            }}
          />
        </label>
        {url && (
          <button
            type="button"
            onClick={onClear}
            className="absolute top-1 right-1 rounded bg-black/55 p-0.5 text-white"
            aria-label={`${label} 그림 지우기`}
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>
      {/* 칸 수는 그림을 올리면 자동으로 채워진다 — 그림 칸 폭에 맞춰 작게 둔다 */}
      <div className="flex w-full items-center gap-1">
        <TileInput
          value={w}
          placeholder={placeholderW}
          allowEmpty={allowEmpty}
          onChange={onW}
          aria-label={`${label} 가로 칸`}
        />
        <span className="text-[10px] text-muted-foreground">×</span>
        <TileInput
          value={h}
          placeholder={placeholderH}
          allowEmpty={allowEmpty}
          onChange={onH}
          aria-label={`${label} 세로 칸`}
        />
      </div>
      <p className="text-center text-[10px] text-muted-foreground">{caption ?? "가로 × 세로 칸"}</p>
    </div>
  );
}

/**
 * 칸 수 입력. 1 이상의 정수만 받는다(0·음수는 입력되지 않는다).
 * 입력 중에는 칸을 다 지울 수 있다 — allowEmpty 면 비운 값을 0 으로 넘기고, 아니면 비운 채 나가면 원래 값으로 돌아간다.
 */
function TileInput({
  value,
  placeholder,
  allowEmpty,
  onChange,
  "aria-label": ariaLabel,
}: {
  value: number | "" | undefined;
  placeholder?: number;
  allowEmpty: boolean;
  onChange: (v: number) => void;
  "aria-label": string;
}) {
  const [text, setText] = useState(value ? String(value) : "");
  // 바깥 값이 바뀌면(다른 아이템을 열거나 저장 후) 따라간다
  useEffect(() => {
    setText(value ? String(value) : "");
  }, [value]);
  return (
    <Input
      type="text"
      inputMode="numeric"
      value={text}
      placeholder={placeholder !== undefined ? String(placeholder) : undefined}
      onChange={(e) => {
        const t = e.target.value.replace(/[^0-9]/g, "");
        if (t === "") {
          setText("");
          if (allowEmpty) onChange(0);
          return;
        }
        const n = Number(t);
        if (n < 1) return;
        setText(String(n));
        onChange(n);
      }}
      onBlur={() => {
        if (!text && !allowEmpty) setText(value ? String(value) : "");
      }}
      aria-label={ariaLabel}
      className="h-6 min-w-0 flex-1 px-1 text-center text-xs"
    />
  );
}
