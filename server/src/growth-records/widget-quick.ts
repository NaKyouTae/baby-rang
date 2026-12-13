import { GrowthRecordType } from '@prisma/client';

/**
 * 홈 화면 위젯의 기록 버튼.
 *
 * 위젯은 아기방 화면의 기록 버튼 중 앞의 네 개를 보여 주고, 누르면 아기방에서 누른 것과 똑같이
 * 기본값으로 바로 기록한다. 앱(app/src/app/home/_components/RoomChrome.tsx, recordDefaults.ts)과
 * 같은 규칙이라 그쪽을 바꾸면 여기도 맞춘다.
 */

/** 아기방 기록 버튼 → 기록 종류. 앱이 고를 수 있게 하는 버튼(MENU_OPTIONS)만 둔다. */
export const WIDGET_ACTION_TYPE: Record<string, GrowthRecordType> = {
  formula: 'FORMULA',
  breast: 'BREASTFEEDING',
  pumped: 'PUMPED_FEEDING',
  pumping: 'PUMPING',
  babyfood: 'BABY_FOOD',
  sleep: 'SLEEP',
  diaper: 'DIAPER',
};

/** 앱의 DEFAULT_MENU — 버튼을 고른 적 없으면 이 순서다. */
const DEFAULT_MENU = [
  'pumping',
  'pumped',
  'diaper',
  'breast',
  'sleep',
  'formula',
  'babyfood',
];

/** 앱의 LEGACY_DEFAULT_MENUS — 예전 기본값이 그대로 저장된 것은 고른 게 아니라고 본다. */
const LEGACY_DEFAULT_MENUS = [
  ['formula', 'breast', 'pumped', 'pumping', 'babyfood', 'sleep', 'diaper'],
  ['pumping', 'diaper', 'pumped', 'sleep', 'breast', 'babyfood', 'formula'],
];

export const WIDGET_BUTTONS = 4;

/** 사용자가 고른 기록 버튼 중 위젯에 올릴 앞의 네 개. */
export function widgetActions(recordMenu: string[] | null | undefined) {
  const known = (recordMenu ?? []).filter((id) => id in WIDGET_ACTION_TYPE);
  const legacy = LEGACY_DEFAULT_MENUS.some(
    (m) => m.length === known.length && m.every((id, i) => id === known[i]),
  );
  const menu = known.length && !legacy ? known : DEFAULT_MENU;
  return menu.slice(0, WIDGET_BUTTONS);
}

/** 기기마다 다른 빠른 기록 기본값. 앱이 위젯에 넘겨 두고, 위젯이 기록할 때 같이 보낸다. */
export interface QuickPrefs {
  diaperKind?: string;
  /** 밤잠 시간대 "HH:MM" (한국 시각) */
  nightStart?: string;
  nightEnd?: string;
  babyFoodUnit?: string;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

/** 앱 buildDefaultRecordData 와 같은 값 — 빠른 버튼으로 바로 저장할 때의 data. */
export function quickRecordData(
  type: GrowthRecordType,
  prefs: QuickPrefs = {},
  now = new Date(),
): Record<string, unknown> {
  switch (type) {
    case 'PUMPING':
      return { pumpingMode: 'LR', volumeMode: 'LR' };
    case 'BABY_FOOD':
      return { amountUnit: prefs.babyFoodUnit === 'g' ? 'g' : 'ml' };
    case 'DIAPER':
      return {
        kind: ['PEE', 'POO', 'BOTH'].includes(prefs.diaperKind ?? '')
          ? prefs.diaperKind
          : 'PEE',
      };
    case 'SLEEP': {
      const start = HHMM.test(prefs.nightStart ?? '')
        ? toMinutes(prefs.nightStart!)
        : toMinutes('19:00');
      const end = HHMM.test(prefs.nightEnd ?? '')
        ? toMinutes(prefs.nightEnd!)
        : toMinutes('07:00');
      // 서버 시간대와 상관없이 한국 시각으로 본다
      const kst = new Date(now.getTime() + 9 * 3600_000);
      const cur = kst.getUTCHours() * 60 + kst.getUTCMinutes();
      const night =
        start === end
          ? false
          : start < end
            ? cur >= start && cur < end
            : cur >= start || cur < end;
      return { kind: night ? 'NIGHT' : 'NAP' };
    }
    default:
      return {};
  }
}
