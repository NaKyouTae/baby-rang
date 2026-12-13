import {
  getBabyFoodDefaultUnit,
  getDiaperDefaultKind,
  getSleepNightRange,
} from '@/app/growth-record/recordDefaults';

interface WidgetBridgeWindow {
  webkit?: {
    messageHandlers?: {
      reloadWidget?: { postMessage: (msg: unknown) => void };
      saveWidgetData?: { postMessage: (msg: WidgetPayload) => void };
      clearWidgetData?: { postMessage: (msg: unknown) => void };
    };
  };
  BabyRangWidget?: {
    reloadWidget?: () => void;
    saveWidgetData?: (json: string) => void;
    clearWidgetData?: () => void;
  };
}

// 위젯이 직접 호출할 백엔드 base URL. NEXT_PUBLIC_ 이라 브라우저에 인라인됨.
// ⚠️ 프로덕션에선 기기에서 접근 가능한 공개 API URL이어야 함(위젯이 직접 호출하므로).
const API_BASE = process.env.NEXT_PUBLIC_API_URL || '';

/**
 * 위젯 기록 버튼이 쓰는 이 기기의 빠른 기록 기본값.
 * 기본값은 기기(localStorage)에 있어서, 위젯이 기록할 때 서버로 같이 보낸다.
 */
type QuickPrefs = { diaperKind: string; nightStart: string; nightEnd: string; babyFoodUnit: string };

type WidgetPayload = { widgetToken: string; apiBaseUrl: string; quickPrefs: QuickPrefs };

function nativeWidget() {
  const w = window as unknown as WidgetBridgeWindow;
  const ios = w.webkit?.messageHandlers;
  if (ios?.saveWidgetData) return { ios, android: undefined };
  if (w.BabyRangWidget?.saveWidgetData) return { ios: undefined, android: w.BabyRangWidget };
  return null;
}

/**
 * 로그인 상태면 위젯 토큰을 발급받아 기록 기본값과 함께 네이티브로 넘긴다
 * (네이티브가 App Group / SharedPreferences 에 저장하고 위젯을 갱신한다).
 * 로그인돼 있지 않으면 위젯이 남은 토큰으로 기록하지 않게 지운다 — 로그아웃·탈퇴는 페이지를 새로 불러와 여기로 온다.
 * 일반 브라우저에서는 아무 일도 하지 않는다.
 */
export async function syncWidget(): Promise<void> {
  const native = nativeWidget();
  if (!native) return;
  try {
    const res = await fetch('/api/widget/token', { method: 'POST' });
    if (res.status === 401) {
      native.ios?.clearWidgetData?.postMessage('clear');
      native.android?.clearWidgetData?.();
      return;
    }
    if (!res.ok) return;
    const { widgetToken } = (await res.json()) as { widgetToken?: string };
    if (!widgetToken) return;
    const range = getSleepNightRange();
    const payload: WidgetPayload = {
      widgetToken,
      apiBaseUrl: API_BASE,
      quickPrefs: {
        diaperKind: getDiaperDefaultKind(),
        nightStart: range.start,
        nightEnd: range.end,
        babyFoodUnit: getBabyFoodDefaultUnit(),
      },
    };
    native.ios?.saveWidgetData?.postMessage(payload);
    native.android?.saveWidgetData?.(JSON.stringify(payload));
  } catch {
    // 위젯은 부가 기능 — 실패해도 앱 동작에 영향 없음
  }
}

/**
 * 네이티브 래퍼(iOS WKWebView / Android) 안에서 홈·잠금화면 위젯을 즉시 새로고침하도록 요청한다.
 * 기록 저장/삭제 직후 호출하면 위젯이 다음 주기(5분±)를 기다리지 않고 최신 값으로 갱신된다.
 * 일반 브라우저에서는 네이티브 핸들러가 없어 아무 일도 하지 않는다.
 */
export function reloadWidget(): void {
  window.dispatchEvent(new Event('growth-records-updated'));
  reloadNativeWidget();
}

/**
 * 네이티브 위젯만 새로고침한다. 다른 기기의 변경을 소켓으로 받아 화면은 이미 맞춘 경우에 쓴다
 * ('growth-records-updated' 를 쏘면 화면들이 같은 값을 API 로 다시 받는다).
 */
export function reloadNativeWidget(): void {
  try {
    const w = window as unknown as WidgetBridgeWindow;
    const ios = w.webkit?.messageHandlers?.reloadWidget;
    if (ios) {
      ios.postMessage('reload');
      return;
    }
    w.BabyRangWidget?.reloadWidget?.();
  } catch {
    // 위젯은 부가 기능 — 실패해도 앱 동작에 영향 없음
  }
}
