package kr.spectrify.babyrang

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/**
 * 앱(웹뷰)과 홈 화면 위젯이 같이 쓰는 저장소. iOS 의 App Group(WidgetShared.swift)에 해당한다.
 *
 * 위젯은 httpOnly 쿠키를 읽을 수 없어서, 앱이 로그인 상태일 때 받아 둔 위젯 토큰으로 서버를 직접 부른다.
 * 서버 응답(widget-summary)은 그대로 저장해 두고, 1분마다 '~분 전'만 다시 그릴 때 쓴다.
 */
object WidgetStore {
    private const val PREFS = "baby_rang_widget"
    private const val K_TOKEN = "token"
    private const val K_API_BASE = "apiBase"
    private const val K_QUICK_PREFS = "quickPrefs"
    private const val K_SELECTED_CHILD = "selectedChildId"
    private const val K_SUMMARY = "summary"
    private const val K_FETCHED_AT = "fetchedAt"

    private fun prefs(context: Context) =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** 웹이 넘겨준 { widgetToken, apiBaseUrl, quickPrefs } 를 저장한다. */
    fun save(context: Context, json: String) {
        val o = JSONObject(json)
        val token = o.optString("widgetToken").takeIf { it.isNotEmpty() } ?: return
        val apiBase = o.optString("apiBaseUrl").takeIf { it.isNotEmpty() } ?: return
        prefs(context).edit()
            .putString(K_TOKEN, token)
            .putString(K_API_BASE, apiBase.trimEnd('/'))
            .apply {
                o.optJSONObject("quickPrefs")?.let { putString(K_QUICK_PREFS, it.toString()) }
            }
            .apply()
    }

    /** 로그아웃 — 위젯이 남은 토큰으로 기록하지 않게 전부 지운다. */
    fun clear(context: Context) {
        prefs(context).edit().clear().apply()
    }

    fun hasToken(context: Context) = prefs(context).getString(K_TOKEN, null) != null

    /** 위젯에 보여 줄 아이. 없으면 서버가 첫 아이를 준다. */
    fun selectedChildId(context: Context): String? =
        prefs(context).getString(K_SELECTED_CHILD, null)

    fun selectChild(context: Context, childId: String) {
        prefs(context).edit().putString(K_SELECTED_CHILD, childId).apply()
    }

    /** 마지막으로 받은 요약. null 이면 아직 못 받았거나 아이가 없다(noChild 는 빈 객체로 둔다). */
    fun cachedSummary(context: Context): JSONObject? =
        prefs(context).getString(K_SUMMARY, null)?.let { runCatching { JSONObject(it) }.getOrNull() }

    fun fetchedAt(context: Context) = prefs(context).getLong(K_FETCHED_AT, 0L)

    private fun cache(context: Context, summary: JSONObject) {
        prefs(context).edit()
            .putString(K_SUMMARY, summary.toString())
            .putLong(K_FETCHED_AT, System.currentTimeMillis())
            .apply()
    }

    sealed interface Result {
        data class Ok(val summary: JSONObject) : Result
        /** 로그인했지만 아이가 없다 */
        data object NoChild : Result
        data object LoggedOut : Result
        data object Failed : Result
    }

    /** 요약을 서버에서 받는다. 네트워크 호출이라 백그라운드 스레드에서 부른다. */
    fun fetchSummary(context: Context): Result {
        val p = prefs(context)
        val token = p.getString(K_TOKEN, null) ?: return Result.LoggedOut
        val base = p.getString(K_API_BASE, null) ?: return Result.LoggedOut
        val child = selectedChildId(context)
        val query = child?.let { "?childId=" + URLEncoder.encode(it, "UTF-8") } ?: ""
        val (code, body) = request("GET", "$base/growth-records/widget-summary$query", token, null)
            ?: return Result.Failed
        return when {
            code == 401 -> Result.LoggedOut
            code !in 200..299 -> Result.Failed
            // 아이가 없으면 서버가 null(빈 본문)을 돌려준다
            body.isBlank() || body == "null" -> {
                cache(context, JSONObject())
                Result.NoChild
            }
            else -> {
                val summary = JSONObject(body)
                cache(context, summary)
                Result.Ok(summary)
            }
        }
    }

    /**
     * 위젯 기록 버튼 — 아기방에서 누른 것과 같이 지금 시각·기본값으로 기록한다.
     * 성공하면 서버가 돌려준 새 요약을 저장하고 수면 종료 여부를 돌려준다. 실패하면 null.
     */
    fun quickRecord(context: Context, action: String, childId: String): Boolean? {
        val p = prefs(context)
        val token = p.getString(K_TOKEN, null) ?: return null
        val base = p.getString(K_API_BASE, null) ?: return null
        val body = JSONObject()
            .put("childId", childId)
            .put("action", action)
            .put("prefs", p.getString(K_QUICK_PREFS, null)?.let { JSONObject(it) } ?: JSONObject())
        val (code, text) = request("POST", "$base/growth-records/widget-quick", token, body.toString())
            ?: return null
        if (code !in 200..299) return null
        val res = runCatching { JSONObject(text) }.getOrNull() ?: return null
        res.optJSONObject("summary")?.let { cache(context, it) }
        return res.optBoolean("ended", false)
    }

    private fun request(method: String, url: String, token: String, json: String?): Pair<Int, String>? =
        runCatching {
            val conn = URL(url).openConnection() as HttpURLConnection
            try {
                conn.requestMethod = method
                // 위젯 갱신은 브로드캐스트 안에서 돈다 — 시스템 제한(10초) 안에 끝나게 짧게 잡는다
                conn.connectTimeout = 6_000
                conn.readTimeout = 6_000
                conn.useCaches = false
                conn.setRequestProperty("Authorization", "Bearer $token")
                if (json != null) {
                    conn.doOutput = true
                    conn.setRequestProperty("Content-Type", "application/json")
                    conn.outputStream.use { it.write(json.toByteArray()) }
                }
                val code = conn.responseCode
                val stream = if (code in 200..299) conn.inputStream else conn.errorStream
                code to (stream?.bufferedReader()?.use { it.readText() } ?: "")
            } finally {
                conn.disconnect()
            }
        }.getOrNull()

    /** 요약의 아이 목록 id 순서 — 다음 아이로 넘길 때 쓴다 */
    fun childOrder(summary: JSONObject): List<String> {
        val arr: JSONArray = summary.optJSONArray("children") ?: return emptyList()
        return (0 until arr.length()).mapNotNull { arr.optJSONObject(it)?.optString("id") }
    }
}
