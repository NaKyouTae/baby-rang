import type { Affordance } from './babySprite';

/**
 * 아이템 쓰임새 — 아기가 이 아이템으로 무엇을 할 수 있는지.
 * 어드민에서 아이템마다 정한 값을 쓰고, 정하지 않은 아이템은 분류로 짐작한다.
 * 공·보행기는 분류로 알 수 없어 반드시 어드민에서 정해야 한다.
 */
const CATEGORY_AFFORDANCE: Partial<Record<string, Affordance[]>> = {
  FURNITURE: ['hold'],
  BED: ['hold', 'bed'],
  RUG: ['soft'],
  TOY: ['play'],
};
const AFFORDANCE_OF: Record<string, Affordance> = {
  HOLD: 'hold',
  SOFT_FLOOR: 'soft',
  BALL: 'ball',
  PUSH_WALKER: 'walker',
  PLAY: 'play',
  SLEEP: 'bed',
  SEAT: 'seat',
  SLIDE: 'slide',
};

export function affordancesOf(item: { affordances?: string[]; category: string }): Affordance[] {
  if (item.affordances?.length) return item.affordances.map((a) => AFFORDANCE_OF[a]).filter(Boolean);
  return CATEGORY_AFFORDANCE[item.category] ?? [];
}
