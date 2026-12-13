package kr.spectrify.babyrang

import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.ActivityInfo
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.webkit.GeolocationPermissions
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import android.graphics.Color
import androidx.appcompat.app.AppCompatActivity
import android.widget.FrameLayout
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import com.google.android.gms.ads.AdListener
import com.google.android.gms.ads.AdRequest
import com.google.android.gms.ads.AdSize
import android.os.SystemClock
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import com.google.android.gms.ads.AdView
import com.google.android.gms.ads.LoadAdError
import com.google.android.gms.ads.MobileAds
import com.kakao.adfit.ads.ba.BannerAdView
import com.kakao.sdk.common.KakaoSdk
import com.navercorp.nid.NaverIdLoginSDK
import com.kakao.sdk.common.util.Utility
import com.kakao.sdk.user.UserApiClient
import kr.spectrify.babyrang.databinding.ActivityMainBinding

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    lateinit var dateTimePicker: NativeDateTimePicker
        private set
    lateinit var numberPicker: NativeNumberPicker
        private set

    /** 웹이 실행되는 주소. iOS 앱과 동일하게 프로덕션을 본다. */
    private val startUrl = "https://babyroom.spectrify.kr/home"

    private var geoOrigin: String? = null
    private var geoCallback: GeolocationPermissions.Callback? = null

    /** 결제. AndroidBridge 가 웹 요청을 여기로 넘긴다. */
    lateinit var billing: BillingManager
        private set

    /** 보석함 보상형 광고. AndroidBridge 가 웹 요청을 여기로 넘긴다. */
    lateinit var rewardedAd: RewardedAdManager
        private set

    /** 카카오 로그인. AndroidBridge 가 웹 요청을 여기로 넘긴다. */
    lateinit var kakaoLogin: KakaoLoginManager
    lateinit var naverLogin: NaverLoginManager
        private set

    /** 지금 붙어 있는 배너. 웹이 고른 네트워크(adNetwork)에 따라 둘 중 하나만 있다. */
    private var adView: AdView? = null
    private var adfitView: BannerAdView? = null
    /** 지금 배너의 네트워크("admob" | "adfit"). 웹이 처음 슬롯을 알려주기 전에는 null. */
    private var adNetwork: String? = null
    /** 광고가 실제로 채워졌는지. 채워지기 전에는 자리를 차지하지 않는다. */
    private var adLoaded = false
    /** 웹이 마지막으로 알려준 슬롯. 아직 못 받았으면 null. */
    private var adSlot: AdSlot? = null
    /** 제스처 내비게이션 핸들 높이(CSS px). 웹의 --native-safe-area-bottom 으로 심는다. */
    private var nativeSafeBottomCssPx = 0f

    @SuppressLint("SetJavaScriptEnabled")
    /** 스플래시를 이미 걷었는지(또는 걷기로 예약했는지). 중복 호출을 막는다. */
    private var splashHidden = false

    /** 이번 실행에 스플래시 홍보 이미지를 띄웠는지 */
    private var promoShown = false

    /** 스플래시가 화면에 뜬 시각. 최소 노출 시간을 재는 기준이다. */
    private val splashStartedAt = SystemClock.elapsedRealtime()

    /**
     * 스플래시 이미지를 걷는다.
     *
     * 웹의 SplashProvider 가 같은 이미지를 이어받으므로 그대로 사라져도 끊겨 보이지 않는다.
     * 짧게 페이드시키는 이유는, 웹 스플래시가 뜨기까지의 한 프레임을 덮기 위해서다.
     */
    private fun hideSplash() {
        if (splashHidden) return
        splashHidden = true

        // 웹이 캐시에서 바로 그려지면 onPageCommitVisible 이 수백 ms 안에 떨어져,
        // 스플래시가 몇 프레임 만에 사라진다. 사용자 눈에는 시스템 스플래시에서
        // 곧장 홈으로 튀는 것처럼 보인다. iOS 와 같이 최소 노출 시간을 보장한다.
        // 홍보 이미지가 떠 있으면 볼 틈이 있도록 조금 더 둔다.
        val shown = SystemClock.elapsedRealtime() - splashStartedAt
        val min = if (promoShown) MIN_PROMO_SPLASH_MS else MIN_SPLASH_MS
        val wait = (min - shown).coerceAtLeast(0L)

        binding.splashView.postDelayed({
            for (v in listOf(binding.splashView, binding.splashPromoView)) {
                v.animate()
                    .alpha(0f)
                    .setDuration(200)
                    .withEndAction { v.visibility = android.view.View.GONE }
                    .start()
            }
        }, wait)
    }

    /**
     * 받아 둔 스플래시 홍보 이미지가 있으면 기본 스플래시 위로 띄우고, 다음 실행을 위해 새 목록을 받는다.
     * 기본 스플래시에서 바로 바꾸면 깜빡여 보여서 짧게 겹쳐 바꾼다.
     */
    private fun showSplashPromo() {
        SplashPromo.current(this)?.let { (id, bitmap) ->
            promoShown = true
            binding.splashPromoView.setImageBitmap(bitmap)
            binding.splashPromoView.visibility = android.view.View.VISIBLE
            binding.splashPromoView.animate().alpha(1f).setDuration(250).start()
            SplashPromo.reportImpression(id)
        }
        SplashPromo.refresh(this)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        // ⚠️ super.onCreate 보다 먼저 불러야 한다.
        //    스플래시 테마(Theme.BabyRang.Starting)를 실제 앱 테마로 갈아끼우는 일을 하므로,
        //    순서가 바뀌면 스플래시 색이 적용되지 않는다.
        installSplashScreen()
        // 폰은 세로 고정, 태블릿(가장 짧은 변 600dp 이상)은 기기 회전을 따른다.
        // 매니페스트의 세로 고정은 폰 기준 기본값이고 태블릿만 여기서 푼다.
        if (resources.configuration.smallestScreenWidthDp >= 600) {
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_FULL_USER
        }
        // 화면 맨 아래까지 그려 하단 광고를 바닥에 붙인다. 앱은 라이트 고정이라 아이콘은 어둡게 둔다.
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
        )
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)
        applySystemBarInsets()
        dateTimePicker = NativeDateTimePicker(this) { script ->
            binding.webView.evaluateJavascript(script, null)
        }
        numberPicker = NativeNumberPicker(this) { script ->
            binding.webView.evaluateJavascript(script, null)
        }

        showSplashPromo()

        // onPageCommitVisible 이 오지 않는 경우(네트워크 오류 등) 대비.
        // 스플래시가 영원히 남아 앱이 멈춘 것처럼 보이는 것을 막는다.
        binding.root.postDelayed({ hideSplash() }, 5000)

        with(binding.webView.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            // 시스템 글자 크기와 관계없이 웹 디자인의 CSS 글자 크기를 유지한다.
            textZoom = 100
            // 웹이 뷰포트를 직접 제어한다(ViewportHeightSetter). 자동 축소를 끈다.
            useWideViewPort = false
            loadWithOverviewMode = false
            builtInZoomControls = false
            displayZoomControls = false
            setSupportZoom(false)
            mediaPlaybackRequiresUserGesture = false
        }

        binding.webView.webViewClient = object : WebViewClient() {
            // 첫 픽셀이 그려지는 시점. onPageFinished 는 JS 번들·데이터까지 끝나야 해서
            // 몇 초씩 걸린다. iOS 의 didCommit 과 같은 자리다.
            override fun onPageCommitVisible(view: WebView, url: String) {
                hideSplash()
                // 새 문서가 열리면 앞서 심은 CSS 변수가 사라지므로 다시 심는다.
                pushNativeSafeBottom()
            }

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest,
            ): Boolean {
                val url = request.url
                val scheme = url.scheme ?: return false

                // 카카오톡·카드사 앱카드 등 커스텀 스킴은 외부 앱으로 넘긴다.
                if (scheme != "http" && scheme != "https") {
                    return openExternal(url)
                }

                // http(s) 는 전부 WebView 안에서 처리한다. iOS(WebView.swift)와 같은 규칙이다.
                //
                // ⚠️ 예전에는 spectrify.kr 이 아닌 호스트를 외부 브라우저로 넘겼는데,
                //    그러면 카카오 로그인(kauth.kakao.com)·카드사 인증처럼 외부 도메인을
                //    거치는 흐름이 통째로 브라우저로 빠져나간다. 브라우저에서 로그인이
                //    끝나면 세션 쿠키는 브라우저에 심기고 앱은 로그아웃 상태로 남는다.
                //    사용자에게는 "웹으로 넘어가서 다시 앱으로 돌아오지 않는다"로 보인다.
                return false
            }
        }

        binding.webView.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(
                msg: android.webkit.ConsoleMessage,
            ): Boolean {
                android.util.Log.i("BabyRangWeb", "${msg.messageLevel()}: ${msg.message()}")
                return true
            }

            override fun onGeolocationPermissionsShowPrompt(
                origin: String,
                callback: GeolocationPermissions.Callback,
            ) {
                // 웹의 위치 요청은 앱 권한이 있어야 의미가 있다.
                // 앱 권한이 없으면 먼저 요청하고, 응답을 받은 뒤 웹에 전달한다.
                val granted = ContextCompat.checkSelfPermission(
                    this@MainActivity,
                    android.Manifest.permission.ACCESS_FINE_LOCATION,
                ) == android.content.pm.PackageManager.PERMISSION_GRANTED

                if (granted) {
                    callback.invoke(origin, true, false)
                    return
                }
                geoOrigin = origin
                geoCallback = callback
                ActivityCompat.requestPermissions(
                    this@MainActivity,
                    arrayOf(android.Manifest.permission.ACCESS_FINE_LOCATION),
                    REQ_LOCATION,
                )
            }
        }

        // 웹이 SPA 히스토리를 쓰므로 뒤로가기는 WebView 에 먼저 넘긴다.
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (binding.webView.canGoBack()) {
                    binding.webView.goBack()
                } else {
                    finish()
                }
            }
        })

        billing = BillingManager(this) { requestId, payload ->
            // 웹의 __playBridge 로 결과를 돌려준다. 문자열 리터럴로 안전하게 감싼다.
            val js = "window.__playBridge && window.__playBridge.resolve(" +
                org.json.JSONObject.quote(requestId) + "," + payload.toString() + ")"
            // ⚠️ Billing 콜백은 백그라운드 스레드에서 온다.
            //    evaluateJavascript 를 UI 스레드 밖에서 부르면 조용히 무시돼
            //    웹의 Promise 가 영원히 대기 상태로 남는다.
            runOnUiThread { binding.webView.evaluateJavascript(js, null) }
        }

        // ⚠️ 매니페스트의 리다이렉트 스킴(kakao<키>)과 반드시 같은 키를 써야 한다.
        //    어긋나면 카카오톡은 열리는데 앱으로 돌아오지 못한다.
        //    그래서 양쪽 모두 build.gradle 의 한 값에서 온다.
        KakaoSdk.init(this, BuildConfig.KAKAO_NATIVE_APP_KEY)

        // 카카오 개발자 콘솔(플랫폼 > Android)에 등록해야 하는 값. 하나라도 어긋나면
        // 카카오톡 로그인이 거부되고 계정 웹 로그인으로 빠진다. 릴리스 빌드는
        // 플레이 앱 서명 키로 다시 서명되므로 기기에서 직접 찍어봐야 알 수 있다.
        android.util.Log.i(
            TAG_AUTH,
            "패키지=$packageName 키해시=${Utility.getKeyHash(this)} " +
                "카카오톡로그인가능=${UserApiClient.instance.isKakaoTalkLoginAvailable(this)}",
        )

        kakaoLogin = KakaoLoginManager(this) { requestId, payload ->
            val js = "window.__kakaoLoginBridge && window.__kakaoLoginBridge.resolve(" +
                org.json.JSONObject.quote(requestId) + "," + payload.toString() + ")"
            // 카카오 콜백은 메인 스레드로 오지만, evaluateJavascript 를 UI 스레드 밖에서
            // 부르면 조용히 무시되므로 결제와 같은 방식으로 한 번 더 보장한다.
            runOnUiThread { binding.webView.evaluateJavascript(js, null) }
        }

        // 네이버 SDK 초기화. 키는 build.gradle 의 buildConfigField 에서 온다.
        // 비어 있으면(아직 발급 전) 초기화를 건너뛴다 — 네이버 로그인만 실패하고
        // 나머지 기능은 그대로 쓸 수 있어야 한다.
        if (BuildConfig.NAVER_CLIENT_ID.isNotEmpty() &&
            BuildConfig.NAVER_CLIENT_SECRET.isNotEmpty()
        ) {
            NaverIdLoginSDK.initialize(
                this,
                BuildConfig.NAVER_CLIENT_ID,
                BuildConfig.NAVER_CLIENT_SECRET,
                "베이비룸",
            )
        } else {
            android.util.Log.w(TAG_AUTH, "NAVER_CLIENT_ID/SECRET 이 비어 있어 초기화를 건너뛴다.")
        }

        naverLogin = NaverLoginManager(this) { requestId, payload ->
            val js = "window.__naverLoginBridge && window.__naverLoginBridge.resolve(" +
                org.json.JSONObject.quote(requestId) + "," + payload.toString() + ")"
            // 카카오와 같은 이유로 UI 스레드에서 호출한다.
            runOnUiThread { binding.webView.evaluateJavascript(js, null) }
        }

        rewardedAd = RewardedAdManager(this) { requestId, payload ->
            val js = "window.__rewardedAdBridge && window.__rewardedAdBridge.resolve(" +
                org.json.JSONObject.quote(requestId) + "," + payload.toString() + ")"
            runOnUiThread { binding.webView.evaluateJavascript(js, null) }
        }

        binding.webView.addJavascriptInterface(AndroidBridge(this), "Android")
        binding.webView.addJavascriptInterface(WidgetBridge(applicationContext), "BabyRangWidget")

        MobileAds.initialize(this) {
            // 보석함을 열 때 바로 띄울 수 있게 미리 받아 둔다.
            rewardedAd.preload()
        }
        // 배너는 웹이 네트워크를 알려줄 때(applyAdSlot) 만든다.

        if (savedInstanceState == null) {
            binding.webView.loadUrl(startUrl)
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        binding.webView.saveState(outState)
    }

    override fun onRestoreInstanceState(savedInstanceState: Bundle) {
        super.onRestoreInstanceState(savedInstanceState)
        binding.webView.restoreState(savedInstanceState)
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray,
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != REQ_LOCATION) return
        val granted = grantResults.firstOrNull() == android.content.pm.PackageManager.PERMISSION_GRANTED
        geoCallback?.invoke(geoOrigin.orEmpty(), granted, false)
        geoOrigin = null
        geoCallback = null
    }

    /**
     * 외부 앱으로 넘긴다. 처리할 앱이 없으면 WebView 안에 그대로 둔다.
     *
     * intent:// 는 ACTION_VIEW 로 그냥 던지면 열리지 않는다. 안드로이드 전용 형식이라
     * parseUri 로 풀어야 실제 대상 앱(패키지·액션)이 나온다. 카카오 웹 로그인 페이지의
     * "카카오톡으로 로그인" 버튼이 이 형식이라, 풀지 않으면 그 버튼이 먹지 않는다.
     * 앱이 없으면 페이지가 심어둔 browser_fallback_url 로 이어간다.
     */
    private fun openExternal(uri: Uri): Boolean {
        if (uri.scheme == "intent") {
            val intent = try {
                Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME)
            } catch (e: java.net.URISyntaxException) {
                return false
            }
            return try {
                // 브라우저에서 넘어온 인텐트라 선택기 정보를 지워야 안전하다.
                intent.addCategory(Intent.CATEGORY_BROWSABLE)
                intent.component = null
                intent.selector = null
                startActivity(intent)
                true
            } catch (e: android.content.ActivityNotFoundException) {
                val fallback = intent.getStringExtra("browser_fallback_url")
                if (fallback != null) {
                    binding.webView.loadUrl(fallback)
                    true
                } else {
                    false
                }
            }
        }

        return try {
            startActivity(Intent(Intent.ACTION_VIEW, uri))
            true
        } catch (e: android.content.ActivityNotFoundException) {
            false
        }
    }

    /**
     * 배너를 웹이 고른 네트워크로 맞춘다. 이미 그 네트워크면 아무것도 하지 않는다.
     * 바꿀 때는 이전 배너를 완전히 치운다. 두 배너가 함께 붙어 있으면 숨긴 쪽도 요청·갱신을 계속한다.
     */
    private fun switchBanner(network: String) {
        if (network == adNetwork) return
        android.util.Log.i(TAG, "배너 네트워크: $adNetwork → $network")
        adView?.destroy()
        adfitView?.destroy()
        adView = null
        adfitView = null
        binding.adContainer.removeAllViews()
        adLoaded = false
        adNetwork = network
        if (network == NETWORK_ADFIT) setUpAdfitBanner() else setUpBanner()
    }

    /**
     * 애드핏 배너(320x50)를 만들어 컨테이너에 붙이고 로드한다.
     * 크기·갱신 주기(60초)는 애드핏 플랫폼에 등록한 값을 SDK 가 따른다.
     */
    private fun setUpAdfitBanner() {
        val view = BannerAdView(this).apply {
            setAdUnitId(AdConfig.adfitBottomBannerUnitId)
            setTestMode(AdConfig.adfitTestMode)
            setAdListener(object : com.kakao.adfit.ads.AdListener {
                override fun onAdLoaded() {
                    android.util.Log.i(TAG, "✅ 애드핏 배너 채움")
                    adLoaded = true
                    layOutBanner()
                }

                override fun onAdFailed(errorCode: Int) {
                    // 202 네트워크, 301·302 노필. 한 번 채워진 뒤의 실패는 이전 광고가 그대로 남으므로
                    // adLoaded 를 되돌리지 않는다. 처음부터 못 채웠으면 아직 false 라 숨겨진 채다.
                    android.util.Log.e(TAG, "애드핏 배너 실패: $errorCode")
                }

                override fun onAdClicked() {}
            })
        }
        adfitView = view
        binding.adContainer.addView(view)
        layOutBanner()
        view.loadAd()
    }

    /** 고정 규격(320x50) AdMob 배너를 만들어 컨테이너에 붙이고 로드한다. */
    private fun setUpBanner() {
        val view = AdView(this).apply {
            setAdSize(AdSize.BANNER)
            adUnitId = AdConfig.bottomBannerUnitId
            adListener = object : AdListener() {
                override fun onAdLoaded() {
                    android.util.Log.i(TAG, "✅ 배너 채움")
                    adLoaded = true
                    layOutBanner()
                }

                override fun onAdFailedToLoad(error: LoadAdError) {
                    // 노필/네트워크/단위 ID 오류를 구분하려면 이 메시지가 필요하다.
                    android.util.Log.e(TAG, "배너 실패: \${error.message}")
                    adLoaded = false
                    layOutBanner()
                }
            }
        }
        adView = view
        binding.adContainer.addView(view)
        layOutBanner()
        view.loadAd(AdRequest.Builder().build())
    }

    /**
     * 웹이 알려준 슬롯 위치에 배너를 맞춘다.
     *
     * 컨테이너(adContainer)를 슬롯 사각형에 맞추고, 배너는 그 안에서 가운데 정렬한다.
     * 배너 폭을 직접 읽어 가운데를 계산하면 아직 측정 전이라 0 이 나와 한쪽으로 쏠린다.
     * 정렬은 레이아웃 시스템에 맡기는 편이 정확하다.
     *
     * 웹은 CSS px 로 보내므로 화면 밀도를 곱해 픽셀로 바꾼다.
     * 슬롯이 없거나(visible=false) 광고가 아직 안 채워졌으면 숨긴다.
     * 높이 0 이나 투명도로만 숨기면 SDK 가 노출로 집계할 수 있어 View 를 실제로 GONE 처리한다.
     */
    fun layOutBanner() {
        val view: android.view.View = adView ?: adfitView ?: return
        val slot = adSlot
        val show = slot?.visible == true && adLoaded

        if (!show) {
            view.visibility = android.view.View.GONE
            return
        }

        val density = resources.displayMetrics.density

        // 1) 컨테이너를 슬롯 사각형에 맞춘다.
        val containerParams = (binding.adContainer.layoutParams as FrameLayout.LayoutParams)
        containerParams.width = slot.width
            ?.let { (it * density).toInt() }
            ?: FrameLayout.LayoutParams.MATCH_PARENT
        containerParams.height = FrameLayout.LayoutParams.WRAP_CONTENT
        containerParams.gravity = android.view.Gravity.BOTTOM or android.view.Gravity.START
        containerParams.leftMargin = (slot.left * density).toInt()
        containerParams.bottomMargin = (slot.bottomInset * density).toInt()
        binding.adContainer.layoutParams = containerParams

        // 2) 배너는 컨테이너 안에서 가운데.
        val adParams = (view.layoutParams as? FrameLayout.LayoutParams)
            ?: FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
            )
        adParams.gravity = android.view.Gravity.CENTER_HORIZONTAL
        view.layoutParams = adParams

        view.visibility = android.view.View.VISIBLE
    }

    /** 웹이 보고한 슬롯을 반영한다. AndroidBridge 가 메인 스레드에서 호출한다. */
    fun applyAdSlot(slot: AdSlot) {
        android.util.Log.i(TAG, "슬롯 수신: $slot")
        adSlot = slot
        // 예전 웹은 network 를 보내지 않았다. 그때는 원래대로 AdMob 이다.
        if (slot.visible) switchBanner(slot.network ?: NETWORK_ADMOB)
        layOutBanner()
    }

    // 애드핏은 화면 생명주기에 맞춰 pause/resume/destroy 를 부르지 않으면 광고 수신에 불이익을 준다.
    override fun onResume() {
        super.onResume()
        adfitView?.resume()
    }

    override fun onPause() {
        adfitView?.pause()
        super.onPause()
    }

    override fun onDestroy() {
        if (::numberPicker.isInitialized) numberPicker.close()
        if (::dateTimePicker.isInitialized) dateTimePicker.close()
        adView?.destroy()
        adfitView?.destroy()
        billing.destroy()
        super.onDestroy()
    }

    /**
     * 시스템 바 영역을 직접 비운다(예전 fitsSystemWindows 대신).
     *
     * 하단 광고를 화면 맨 아래에 붙이려면 WebView 가 내비게이션 바 영역까지 이어져야 한다.
     * - 제스처 내비게이션: 얇은 핸들뿐이라 그 아래까지 WebView 를 늘린다. 핸들 높이는 웹에
     *   --native-safe-area-bottom 으로 알려 iOS 홈 인디케이터와 똑같이 처리하게 한다.
     *   (안드로이드 WebView 의 env(safe-area-inset-bottom) 은 내비게이션 바를 못 잡는 버전이 많다.)
     * - 3버튼 내비게이션: 버튼이 광고를 덮어 오클릭이 나므로 예전처럼 버튼 위에서 끝낸다.
     *   tappableElement 가 바로 이 '누를 수 있는 바' 높이라, 제스처 모드에서는 0 이다.
     * - 키보드가 열리면 키보드 위에서 끝낸다(adjustResize 대신).
     */
    private fun applySystemBarInsets() {
        ViewCompat.setOnApplyWindowInsetsListener(binding.root) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
            )
            val tappable = insets.getInsets(WindowInsetsCompat.Type.tappableElement()).bottom
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
            val bottomPadding = maxOf(tappable, ime)
            view.setPadding(bars.left, bars.top, bars.right, bottomPadding)

            val safeBottomPx = if (ime > 0) 0 else (bars.bottom - tappable).coerceAtLeast(0)
            nativeSafeBottomCssPx = safeBottomPx / resources.displayMetrics.density
            pushNativeSafeBottom()
            WindowInsetsCompat.CONSUMED
        }
    }

    /** 제스처 핸들 높이를 웹 CSS 변수로 심는다. 1 CSS px = 1dp(textZoom 100, 와이드 뷰포트 끔). */
    private fun pushNativeSafeBottom() {
        val js = "document.documentElement.style.setProperty(" +
            "'--native-safe-area-bottom','${nativeSafeBottomCssPx}px')"
        binding.webView.evaluateJavascript(js, null)
    }

    /** 앱 설정 화면을 연다. 웹의 openLocationSettings() 가 호출한다. */
    fun openAppSettings() {
        val intent = Intent(
            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.fromParts("package", packageName, null),
        )
        startActivity(intent)
    }

    private companion object {
        /** 스플래시 최소 노출 시간(ms). iOS 의 브랜드 노출 1초와 맞춘다. */
        const val MIN_SPLASH_MS = 1000L
        /** 스플래시 홍보 이미지가 있을 때의 최소 노출 시간 */
        const val MIN_PROMO_SPLASH_MS = 2000L

        const val REQ_LOCATION = 1001
        const val TAG = "BabyRangAd"

        /** 웹이 adSlot 의 network 로 보내는 값. */
        const val NETWORK_ADMOB = "admob"
        const val NETWORK_ADFIT = "adfit"

        /** 카카오 로그인 진단 로그 태그. `adb logcat -s BabyRangAuth` 로 본다. */
        const val TAG_AUTH = "BabyRangAuth"
    }
}
