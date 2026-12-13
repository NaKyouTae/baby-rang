package kr.spectrify.babyrang

import android.content.Context
import android.webkit.JavascriptInterface

/**
 * 웹에 `window.BabyRangWidget` 로 노출되는 위젯 브리지. iOS 의 saveWidgetData·clearWidgetData·reloadWidget
 * 메시지 핸들러와 같은 일을 한다(app/src/lib/widgetBridge.ts).
 */
class WidgetBridge(private val context: Context) {

    /** 로그인 상태의 앱이 { widgetToken, apiBaseUrl, quickPrefs } 를 넘긴다. */
    @JavascriptInterface
    fun saveWidgetData(json: String) {
        runCatching { WidgetStore.save(context, json) }
        BabyRangWidgetProvider.requestRefresh(context)
    }

    /** 로그아웃 — 위젯이 남은 토큰으로 기록하지 않게 지운다. */
    @JavascriptInterface
    fun clearWidgetData() {
        WidgetStore.clear(context)
        BabyRangWidgetProvider.requestRefresh(context)
    }

    /** 앱에서 기록을 저장·삭제한 직후 — 위젯이 다음 갱신을 기다리지 않고 바로 다시 받는다. */
    @JavascriptInterface
    fun reloadWidget() {
        BabyRangWidgetProvider.requestRefresh(context)
    }
}
