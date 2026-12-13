package kr.spectrify.babyrang

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.View
import android.widget.RemoteViews
import android.widget.Toast
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone

/**
 * 홈 화면 위젯 — 아기방 화면처럼 마지막 수면·수유·기저귀 경과 시간을 보여 주고,
 * 아기방 기록 버튼 중 앞의 네 개를 눌러 바로 기록한다. iOS BabyRangWidget 과 같은 구성이다.
 *
 * - 서버 값은 15분마다(또는 앱에서 기록하면 바로) 다시 받고,
 *   '~분 전'은 1분마다 저장해 둔 값으로 다시 그린다. 화면이 꺼져 있으면 깨우지 않는다.
 * - 버튼·다음 아이·갱신은 전부 이 리시버로 오는 브로드캐스트다. 네트워크는 goAsync 로 백그라운드에서 한다.
 */
class BabyRangWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        refreshAsync(context, fetch = true)
    }

    override fun onEnabled(context: Context) {
        scheduleTick(context)
    }

    override fun onDisabled(context: Context) {
        alarmManager(context).cancel(actionIntent(context, ACTION_TICK, 0))
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        when (intent.action) {
            ACTION_REFRESH -> refreshAsync(context, fetch = true)
            ACTION_TICK -> {
                // 서버 값이 오래됐을 때만 다시 받는다. 나머지는 '~분 전'만 다시 그린다.
                val stale = System.currentTimeMillis() - WidgetStore.fetchedAt(context) > FETCH_INTERVAL_MS
                refreshAsync(context, fetch = stale)
            }
            ACTION_NEXT_CHILD -> {
                val summary = WidgetStore.cachedSummary(context) ?: return
                val order = WidgetStore.childOrder(summary)
                if (order.size < 2) return
                val cur = order.indexOf(summary.optString("childId")).coerceAtLeast(0)
                WidgetStore.selectChild(context, order[(cur + 1) % order.size])
                refreshAsync(context, fetch = true)
            }
            ACTION_QUICK -> {
                val action = intent.getStringExtra(EXTRA_ACTION) ?: return
                val childId = intent.getStringExtra(EXTRA_CHILD) ?: return
                quickAsync(context, action, childId)
            }
        }
    }

    private fun refreshAsync(context: Context, fetch: Boolean) {
        val pending = goAsync()
        Thread {
            try {
                val state = if (fetch) WidgetStore.fetchSummary(context) else null
                render(context, state)
            } finally {
                pending.finish()
            }
        }.start()
    }

    private fun quickAsync(context: Context, action: String, childId: String) {
        val pending = goAsync()
        // 누른 버튼을 먼저 '기록 중…'으로 바꿔 눌린 게 바로 보이게 한다
        render(context, null, pendingAction = action)
        Thread {
            try {
                val ended = WidgetStore.quickRecord(context, action, childId)
                val label = LABEL[action] ?: action
                toast(
                    context,
                    when (ended) {
                        null -> "기록하지 못했어요. 잠시 후 다시 눌러 주세요."
                        true -> "수면 종료 기록 완료"
                        false -> "$label 기록 완료"
                    },
                )
                render(context, null)
            } finally {
                pending.finish()
            }
        }.start()
    }

    private fun toast(context: Context, text: String) {
        Handler(Looper.getMainLooper()).post {
            Toast.makeText(context.applicationContext, text, Toast.LENGTH_SHORT).show()
        }
    }

    companion object {
        const val ACTION_REFRESH = "kr.spectrify.babyrang.widget.REFRESH"
        private const val ACTION_TICK = "kr.spectrify.babyrang.widget.TICK"
        private const val ACTION_NEXT_CHILD = "kr.spectrify.babyrang.widget.NEXT_CHILD"
        private const val ACTION_QUICK = "kr.spectrify.babyrang.widget.QUICK"
        private const val EXTRA_ACTION = "action"
        private const val EXTRA_CHILD = "childId"
        private const val FETCH_INTERVAL_MS = 15 * 60_000L

        /** 아기방 기록 버튼 — 앱 RoomChrome 의 MENU_OPTIONS 와 같은 id·이름 */
        private val LABEL = mapOf(
            "formula" to "분유수유",
            "breast" to "모유수유",
            "pumped" to "유축수유",
            "pumping" to "유축",
            "babyfood" to "이유식",
            "sleep" to "수면",
            "diaper" to "기저귀",
        )
        private val ICON = mapOf(
            "formula" to R.drawable.act_formula,
            "breast" to R.drawable.act_breast,
            "pumped" to R.drawable.act_pumped,
            "pumping" to R.drawable.act_pumping,
            "babyfood" to R.drawable.act_babyfood,
            "sleep" to R.drawable.act_sleep,
            "diaper" to R.drawable.act_diaper,
        )
        /** 버튼을 고른 적 없을 때 앱이 보여 주는 앞의 네 개(DEFAULT_MENU) */
        private val FALLBACK_ACTIONS = listOf("pumping", "pumped", "diaper", "breast")

        private val BUTTONS = listOf(
            Triple(R.id.widget_btn_1, R.id.widget_icon_1, R.id.widget_label_1),
            Triple(R.id.widget_btn_2, R.id.widget_icon_2, R.id.widget_label_2),
            Triple(R.id.widget_btn_3, R.id.widget_icon_3, R.id.widget_label_3),
            Triple(R.id.widget_btn_4, R.id.widget_icon_4, R.id.widget_label_4),
        )

        private val KST: TimeZone = TimeZone.getTimeZone("Asia/Seoul")
        private val UTC: TimeZone = TimeZone.getTimeZone("UTC")

        /** 앱이 기록을 저장·삭제했을 때 부른다(웹의 reloadWidget). 위젯이 없으면 아무 일도 없다. */
        fun requestRefresh(context: Context) {
            context.sendBroadcast(
                Intent(context, BabyRangWidgetProvider::class.java).setAction(ACTION_REFRESH),
            )
        }

        private fun alarmManager(context: Context) =
            context.getSystemService(Context.ALARM_SERVICE) as AlarmManager

        /** 1분마다 '~분 전'을 다시 그린다. ELAPSED_REALTIME(깨우지 않음)이라 화면이 꺼져 있으면 쉬었다가 켜지면 맞춘다. */
        private fun scheduleTick(context: Context) {
            alarmManager(context).setRepeating(
                AlarmManager.ELAPSED_REALTIME,
                SystemClock.elapsedRealtime() + 60_000L,
                60_000L,
                actionIntent(context, ACTION_TICK, 0),
            )
        }

        private fun actionIntent(
            context: Context,
            action: String,
            requestCode: Int,
            extras: Intent.() -> Unit = {},
        ): PendingIntent =
            PendingIntent.getBroadcast(
                context,
                requestCode,
                Intent(context, BabyRangWidgetProvider::class.java).setAction(action).apply(extras),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )

        private fun openAppIntent(context: Context): PendingIntent =
            PendingIntent.getActivity(
                context,
                0,
                Intent(context, MainActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )

        /**
         * 위젯을 그린다. state 가 null 이면 저장해 둔 요약으로 그린다(시간만 다시 계산).
         * pendingAction 은 방금 눌러 저장 중인 버튼 — 이름 대신 '기록 중…'을 보여 준다.
         */
        private fun render(context: Context, state: WidgetStore.Result?, pendingAction: String? = null) {
            val manager = AppWidgetManager.getInstance(context)
            val ids = manager.getAppWidgetIds(ComponentName(context, BabyRangWidgetProvider::class.java))
            if (ids.isEmpty()) return
            // 위젯이 있으면 1분 갱신이 걸려 있게 한다(재부팅·앱 업데이트 뒤에도 다시 건다)
            scheduleTick(context)

            val views = RemoteViews(context.packageName, R.layout.widget_baby)
            views.setOnClickPendingIntent(R.id.widget_root, openAppIntent(context))

            val summary: JSONObject? = when {
                !WidgetStore.hasToken(context) || state == WidgetStore.Result.LoggedOut -> null
                state is WidgetStore.Result.Ok -> state.summary
                else -> WidgetStore.cachedSummary(context)
            }
            val status = when {
                !WidgetStore.hasToken(context) || state == WidgetStore.Result.LoggedOut -> "로그인 필요"
                summary == null -> "불러오는 중…"
                !summary.has("childId") -> "아이 등록 필요"
                else -> null
            }
            if (status != null || summary == null) {
                views.setViewVisibility(R.id.widget_content, View.GONE)
                views.setViewVisibility(R.id.widget_status, View.VISIBLE)
                views.setTextViewText(R.id.widget_status, status ?: "")
                manager.updateAppWidget(ids, views)
                return
            }
            views.setViewVisibility(R.id.widget_content, View.VISIBLE)
            views.setViewVisibility(R.id.widget_status, View.GONE)

            val now = System.currentTimeMillis()
            val childId = summary.optString("childId")
            views.setTextViewText(R.id.widget_name, summary.optString("childName"))
            views.setTextViewText(R.id.widget_dday, ddayText(summary.optNullableString("birthDate")))
            // 아기방 화면과 같은 순서·이름
            views.setTextViewText(R.id.widget_sleep, elapsed(summary.optNullableString("lastSleepAt"), now))
            views.setTextViewText(R.id.widget_feeding, elapsed(summary.optNullableString("lastFeedingAt"), now))
            views.setTextViewText(R.id.widget_diaper, elapsed(summary.optNullableString("lastDiaperAt"), now))

            val multi = WidgetStore.childOrder(summary).size > 1
            views.setViewVisibility(R.id.widget_next, if (multi) View.VISIBLE else View.GONE)
            views.setOnClickPendingIntent(R.id.widget_next, actionIntent(context, ACTION_NEXT_CHILD, 1))
            views.setOnClickPendingIntent(R.id.widget_refresh, actionIntent(context, ACTION_REFRESH, 2))

            val canEndSleep = summary.optBoolean("canEndSleep", false)
            val actions = summary.optJSONArray("quickActions")
                ?.let { arr -> (0 until arr.length()).map { arr.optString(it) }.filter { it in LABEL } }
                ?.takeIf { it.isNotEmpty() }
                ?: FALLBACK_ACTIONS
            BUTTONS.forEachIndexed { i, (btn, icon, label) ->
                val action = actions.getOrNull(i)
                if (action == null) {
                    views.setViewVisibility(btn, View.INVISIBLE)
                    return@forEachIndexed
                }
                views.setViewVisibility(btn, View.VISIBLE)
                views.setImageViewResource(icon, ICON.getValue(action))
                val text = when {
                    action == pendingAction -> "기록 중…"
                    action == "sleep" && canEndSleep -> "수면종료"
                    else -> LABEL.getValue(action)
                }
                views.setTextViewText(label, text)
                views.setContentDescription(btn, "$text 기록")
                // 버튼마다 요청 코드를 달리해야 서로의 PendingIntent 를 덮어쓰지 않는다
                views.setOnClickPendingIntent(
                    btn,
                    actionIntent(context, ACTION_QUICK, 10 + i) {
                        putExtra(EXTRA_ACTION, action)
                        putExtra(EXTRA_CHILD, childId)
                    },
                )
            }
            manager.updateAppWidget(ids, views)
        }

        private fun JSONObject.optNullableString(key: String): String? =
            if (isNull(key)) null else optString(key).takeIf { it.isNotEmpty() }

        /** 앱 formatElapsed 와 같은 표기 — 일 단위로 묶지 않고 시간을 그대로 쌓는다 */
        private fun elapsed(iso: String?, now: Long): String {
            if (iso == null) return "기록 없음"
            val at = parseIso(iso) ?: return "기록 없음"
            val min = ((now - at) / 60_000L).coerceAtLeast(0)
            if (min < 1) return "방금 전"
            if (min < 60) return "${min}분 전"
            val h = min / 60
            val m = min % 60
            return if (m == 0L) "${h}시간 전" else "${h}시간 ${m}분 전"
        }

        /** 서버 시각(ISO, UTC) → 밀리초. java.time 은 minSdk 24 에서 못 쓴다. */
        private fun parseIso(iso: String): Long? {
            for (pattern in listOf("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", "yyyy-MM-dd'T'HH:mm:ss'Z'")) {
                val f = SimpleDateFormat(pattern, Locale.US).apply { timeZone = UTC }
                runCatching { f.parse(iso)?.time }.getOrNull()?.let { return it }
            }
            return null
        }

        /** 앱 childAge 와 같은 규칙 — 한국 날짜 기준, 태어난 날이 D+1 */
        private fun ddayText(birth: String?): String {
            val parts = birth?.split("-")?.mapNotNull { it.toIntOrNull() }?.takeIf { it.size == 3 } ?: return ""
            // 두 날짜를 같은 기준(UTC 자정)에 놓고 날 수를 센다
            val b = Calendar.getInstance(UTC).apply { clear(); set(parts[0], parts[1] - 1, parts[2]) }
            val today = Calendar.getInstance(KST)
            val t = Calendar.getInstance(UTC).apply {
                clear()
                set(today.get(Calendar.YEAR), today.get(Calendar.MONTH), today.get(Calendar.DAY_OF_MONTH))
            }
            val days = (t.timeInMillis - b.timeInMillis) / 86_400_000L + 1
            return "D+${days.coerceAtLeast(1)}"
        }
    }
}
