import SwiftUI
import WebKit
import CoreLocation
import OSLog
import WidgetKit

struct WebView: UIViewRepresentable {
    let url: URL
    /// 웹이 보고하는 앱 배너 슬롯 위치를 담을 모델.
    let adSlot: AdSlotModel
    let onLoad: () -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(adSlot: adSlot, onLoad: onLoad)
    }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.allowsInlineMediaPlayback = true

        let preferences = WKWebpagePreferences()
        preferences.allowsContentJavaScript = true
        configuration.defaultWebpagePreferences = preferences

        // openSettings 메시지 핸들러 등록
        let contentController = configuration.userContentController
        contentController.add(context.coordinator, name: "openSettings")
        contentController.add(context.coordinator, name: "selectionFeedback")
        contentController.add(context.coordinator, name: "numberPicker")
        contentController.add(context.coordinator, name: "dateTimePicker")
        // 홈 화면 위젯용 토큰/설정 저장 핸들러
        contentController.add(context.coordinator, name: "saveWidgetData")
        contentController.add(context.coordinator, name: "clearWidgetData")
        // 기록 저장/삭제 직후 위젯 즉시 갱신 요청
        contentController.add(context.coordinator, name: "reloadWidget")
        // 앱 배너를 놓을 슬롯 위치 보고
        contentController.add(context.coordinator, name: "adSlot")
        // StoreKit 인앱결제 브릿지 (iapProducts / iapPurchase / iapFinish)
        for name in StoreKitBridge.handlerNames {
            contentController.add(context.coordinator, name: name)
        }
        // 카카오톡 앱 로그인 브릿지
        contentController.add(context.coordinator, name: KakaoLoginBridge.handlerName)
        // 네이버앱 로그인 브릿지
        contentController.add(context.coordinator, name: NaverLoginBridge.handlerName)
        // 보석함 보상형 광고 브릿지
        contentController.add(context.coordinator, name: RewardedAdBridge.handlerName)

        // 이 빌드가 띄울 수 있는 배너 네트워크를 웹에 알린다.
        // 웹은 이 값을 보고 adSlot 메시지의 network 를 고른다. 이 스크립트가 없는
        // 예전 빌드는 AdMob 만 띄울 수 있으므로, 웹은 값이 없으면 AdMob 전용으로 취급한다.
        // 페이지 스크립트보다 먼저 읽혀야 해서 atDocumentStart 에 주입한다.
        contentController.addUserScript(WKUserScript(
            source: #"window.__babyrangBannerNetworks = ["admob","adfit"];"#,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true,
        ))

        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.scrollView.bounces = false
        #if DEBUG
        // 개발 빌드만 맥 Safari 웹 속성(개발자용 메뉴)으로 들여다볼 수 있게 한다(발열·성능 측정용). 스토어 빌드는 막아 둔다.
        webView.isInspectable = true
        #endif
        // WebView 가 상태바·홈 인디케이터 영역까지 덮는다(BabyRangApp). 스크롤뷰가 그만큼
        // 콘텐츠 인셋을 자동으로 더하면 웹이 env(safe-area-inset-*) 로 비우는 것과 겹쳐
        // 두 번 밀린다. 인셋은 웹이 env() 로만 처리하게 한다.
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.isOpaque = false
        webView.backgroundColor = .white

        webView.scrollView.showsVerticalScrollIndicator = false
        webView.scrollView.showsHorizontalScrollIndicator = false

        // 브릿지가 결과를 돌려보낼 대상. WebView 가 Coordinator 를 소유하므로 약한 참조다.
        context.coordinator.storeKit.webView = webView
        context.coordinator.kakaoLogin.webView = webView
        context.coordinator.naverLogin.webView = webView
        context.coordinator.rewardedAd.webView = webView
        context.coordinator.numberPicker.webView = webView
        context.coordinator.dateTimePicker.webView = webView
        // 앱 밖에서 확정된 거래(보호자 승인, 중단 후 복구)를 받아 웹에 넘긴다.
        context.coordinator.storeKit.startTransactionListener()

        webView.load(URLRequest(url: url))
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {}

    class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, CLLocationManagerDelegate {
        private let locationManager = CLLocationManager()
        private var permissionCompletion: ((Bool) -> Void)?
        private let onLoad: () -> Void
        private let adSlot: AdSlotModel
        private var hasNotifiedLoad = false
        private let selectionFeedback = UIImpactFeedbackGenerator(style: .light)
        /// 인앱결제 요청을 처리한다. makeUIView 에서 webView 를 물려준다.
        let storeKit = StoreKitBridge()
        /// 카카오톡 앱 로그인을 처리한다.
        let kakaoLogin = KakaoLoginBridge()
        /// 네이버앱 로그인을 처리한다.
        let naverLogin = NaverLoginBridge()
        /// 보석함 보상형 광고를 처리한다.
        let rewardedAd = RewardedAdBridge()
        let numberPicker = NumberPickerBridge()
        let dateTimePicker = DateTimePickerBridge()

        init(adSlot: AdSlotModel, onLoad: @escaping () -> Void) {
            self.adSlot = adSlot
            self.onLoad = onLoad
            super.init()
            locationManager.delegate = self

            // 앱 시작 시 위치 권한이 아직 결정되지 않았으면 요청
            // → iOS 설정에 앱 항목이 생성되어 openSettingsURLString이 앱 설정으로 이동함
            if locationManager.authorizationStatus == .notDetermined {
                locationManager.requestWhenInUseAuthorization()
            }
        }

        // MARK: - WKScriptMessageHandler

        func userContentController(_ userContentController: WKUserContentController,
                                   didReceive message: WKScriptMessage) {
            // 인앱결제 메시지는 StoreKitBridge 가 통째로 처리한다.
            // WKScriptMessageHandler 콜백은 항상 메인 스레드에서 불리므로,
            // @MainActor 인 브릿지를 여기서 바로 부를 수 있다.
            if StoreKitBridge.handlerNames.contains(message.name) {
                MainActor.assumeIsolated { storeKit.handle(message) }
                return
            }
            if message.name == KakaoLoginBridge.handlerName {
                MainActor.assumeIsolated { kakaoLogin.handle(message) }
                return
            }
            if message.name == NaverLoginBridge.handlerName {
                MainActor.assumeIsolated { naverLogin.handle(message) }
                return
            }
            if message.name == RewardedAdBridge.handlerName {
                MainActor.assumeIsolated { rewardedAd.handle(message) }
                return
            }

            if message.name == "dateTimePicker" {
                MainActor.assumeIsolated { dateTimePicker.handle(message) }
                return
            }
            if message.name == "numberPicker" {
                MainActor.assumeIsolated { numberPicker.handle(message) }
                return
            }
            if message.name == "selectionFeedback" {
                selectionFeedback.impactOccurred(intensity: 0.65)
                selectionFeedback.prepare()
                return
            }

            if message.name == "openSettings" {
                if let url = URL(string: UIApplication.openSettingsURLString) {
                    DispatchQueue.main.async {
                        UIApplication.shared.open(url)
                    }
                }
            } else if message.name == "saveWidgetData" {
                // 웹이 { widgetToken, apiBaseUrl, quickPrefs }을 넘겨줌 → App Group 저장 후 위젯 갱신
                guard let body = message.body as? [String: Any],
                      let token = body["widgetToken"] as? String,
                      let apiBase = body["apiBaseUrl"] as? String else { return }
                WidgetShared.save(
                    token: token,
                    apiBase: apiBase,
                    quickPrefs: body["quickPrefs"] as? [String: Any]
                )
                WidgetCenter.shared.reloadAllTimelines()
            } else if message.name == "clearWidgetData" {
                // 로그아웃 시 위젯 데이터 제거
                WidgetShared.clear()
                WidgetCenter.shared.reloadAllTimelines()
            } else if message.name == "reloadWidget" {
                // 기록 저장/삭제 직후 웹이 요청 → 위젯 타임라인 즉시 갱신
                WidgetCenter.shared.reloadAllTimelines()
            } else if message.name == "adSlot" {
                // 웹이 { visible, bottomInset, height } 를 보낸다.
                // visible 이 false 면 이 화면엔 배너 자리가 없다.
                let body = message.body as? [String: Any]
                let visible = body?["visible"] as? Bool ?? false
                let inset = (body?["bottomInset"] as? NSNumber)?.doubleValue
                let height = (body?["height"] as? NSNumber)?.doubleValue ?? 0
                let width = (body?["width"] as? NSNumber)?.doubleValue
                let left = (body?["left"] as? NSNumber)?.doubleValue ?? 0
                // 어느 광고 네트워크를 띄울지("admob" | "adfit").
                // visible:true 인데 비어 있으면 network 필드 이전의 웹이므로 admob 으로 본다.
                // visible:false 는 생략해도 되므로 nil 로 넘겨 현재 네트워크를 유지한다.
                let network = (body?["network"] as? String) ?? (visible ? AdSlotModel.admob : nil)
                adLogger.info(
                    "슬롯 수신: visible=\(visible, privacy: .public) bottom=\(inset ?? -1, privacy: .public) h=\(height, privacy: .public) w=\(width ?? -1, privacy: .public) left=\(left, privacy: .public) network=\(network ?? "-", privacy: .public)",
                )
                Task { @MainActor [adSlot] in
                    adSlot.update(
                        bottomInset: visible ? inset.map { CGFloat($0) } : nil,
                        height: CGFloat(height),
                        width: width.map { CGFloat($0) },
                        left: CGFloat(left),
                        network: network,
                    )
                }
            }
        }

        // MARK: - 외부 페이지에서 배너 감추기

        /// 우리 서비스 도메인. 이 밖의 페이지에서는 배너를 숨긴다.
        private static let serviceHost = "spectrify.kr"

        /// 우리 도메인이 아닌 페이지로 넘어가면 배너를 즉시 감춘다.
        ///
        /// 배너 좌표는 웹(AppAdSlotReporter)이 보고한 값만 따른다. 카카오 로그인이나
        /// 카드사 인증 페이지에는 그 보고를 하는 코드가 없어서, 직전 화면의 좌표가
        /// 그대로 남은 채 배너가 남의 페이지 위에 떠 버튼을 덮는다
        /// (카카오 '계속하기' 버튼이 가려졌던 원인).
        ///
        /// 남의 페이지 위에 우리 광고를 얹는 것 자체가 AdMob 정책 위반이기도 하다.
        /// 우리 도메인으로 돌아오면 웹이 다시 보고하므로 여기서 되살릴 필요는 없다.
        private func hideBannerIfOffsite(_ url: URL?) {
            let host = url?.host ?? ""
            let isOurs = host == Self.serviceHost || host.hasSuffix("." + Self.serviceHost)
            guard !isOurs else { return }
            adLogger.info("외부 페이지라 배너 숨김: host=\(host, privacy: .public)")
            Task { @MainActor [adSlot] in
                adSlot.update(bottomInset: nil, height: 0, width: nil, left: 0)
            }
        }

        // MARK: - WKNavigationDelegate

        func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
            hideBannerIfOffsite(webView.url)

            // HTML 응답이 수신되어 렌더링이 시작되는 시점에 스플래시 페이드아웃을 트리거.
            // didFinish(전체 로드 완료)를 기다리면 JS 번들/데이터 페치까지 끝나야 해서 5초 이상 걸림.
            // didCommit 시점엔 이미 SSR HTML이 그려지고, 웹의 SplashProvider가 동일 splash 이미지로
            // 이어받기 때문에 끊김 없이 전환됨.
            // 중복 호출 방지 (Next.js SPA 내비 시 재호출 가능)
            guard !hasNotifiedLoad else { return }
            hasNotifiedLoad = true
            onLoad()
        }

        func webView(_ webView: WKWebView,
                     decidePolicyFor navigationAction: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            if let url = navigationAction.request.url,
               let scheme = url.scheme,
               !scheme.hasPrefix("http"), scheme != "about", scheme != "blob" {
                // 카카오톡·카드사 앱카드 등 커스텀 URL 스킴은 외부 앱으로 열기
                openExternalApp(url, from: webView)
                decisionHandler(.cancel)
                return
            }

            // http(s) 내비게이션은 모두 WebView 안에서 처리한다.
            // 예전에는 spectrify.kr 이 아닌 호스트의 linkActivated 를 사파리로 넘겼는데,
            // 카드사 인증 페이지의 <a> 기반 버튼까지 사파리로 튕겨나가면서
            // 세션이 끊겨 "비정상적인 시도" 오류가 났다.
            // 새 창(target="_blank")으로 여는 외부 링크는 createWebViewWith 에서 처리한다.
            // ⚠️ targetFrame 이 nil 인 경우(iframe 최초 로드, target=_blank)를
            //    메인 프레임으로 간주하면, 페이지 안의 서드파티 iframe 이 열릴 때마다
            //    배너가 꺼진다. 확실히 메인 프레임일 때만 판단한다.
            //    메인 프레임 교체는 아래 didCommit 이 확실하게 잡아준다.
            if navigationAction.targetFrame?.isMainFrame == true {
                hideBannerIfOffsite(navigationAction.request.url)
            }

            decisionHandler(.allow)
        }

        /// 외부 앱 스킴을 연다. 해당 앱이 설치돼 있지 않으면 WebView 안에서 사용자에게 알린다.
        /// canOpenURL 대신 open(completionHandler:) 를 쓰는 이유: canOpenURL 은 Info.plist 의
        /// LSApplicationQueriesSchemes 에 등록된 스킴만 true 를 돌려주는데,
        /// 카드사 앱 스킴은 카드사마다 다르고 수시로 바뀌어 전부 등록해 둘 수 없다.
        private func openExternalApp(_ url: URL, from webView: WKWebView) {
            UIApplication.shared.open(url, options: [:]) { [weak webView] success in
                guard !success, let webView else { return }
                let message = "결제에 필요한 앱이 설치되어 있지 않습니다. "
                    + "앱스토어에서 설치한 뒤 다시 시도해 주세요."
                let escaped = message.replacingOccurrences(of: "'", with: "\\'")
                webView.evaluateJavaScript("alert('\(escaped)')")
            }
        }

        // MARK: - WKUIDelegate (popup / window.open)

        /// 카드사 인증 페이지 일부는 window.open 으로 창을 띄운다.
        /// 이 델리게이트를 구현하지 않으면 WKWebView 가 해당 내비게이션을 조용히 버려서
        /// 인증 화면이 아예 뜨지 않는다.
        func webView(_ webView: WKWebView,
                     createWebViewWith configuration: WKWebViewConfiguration,
                     for navigationAction: WKNavigationAction,
                     windowFeatures: WKWindowFeatures) -> WKWebView? {
            guard let url = navigationAction.request.url else { return nil }

            if let scheme = url.scheme,
               !scheme.hasPrefix("http"), scheme != "about", scheme != "blob" {
                openExternalApp(url, from: webView)
                return nil
            }

            if let host = url.host, !host.contains("spectrify.kr"),
               navigationAction.navigationType == .linkActivated {
                // 서비스 외부 사이트를 새 창으로 여는 링크는 사파리로 넘긴다.
                UIApplication.shared.open(url)
                return nil
            }

            // 그 외 새 창 요청(결제/인증 팝업 포함)은 현재 WebView 에서 이어서 연다.
            webView.load(navigationAction.request)
            return nil
        }

        /// 팝업이 window.close() 를 호출하면 원래 화면으로 되돌린다.
        /// createWebViewWith 에서 같은 WebView 에 로드했기 때문에 닫기 = 뒤로 가기다.
        func webViewDidClose(_ webView: WKWebView) {
            if webView.canGoBack {
                webView.goBack()
            }
        }

        /// 웹 화면 프로세스가 죽었을 때(주로 메모리 부족) 다시 불러온다.
        /// 이걸 처리하지 않으면 WebView 는 하얀 화면인 채로 멈춰 앱을 껐다 켜야만 돌아온다.
        /// reload 가 아니라 홈으로 간다 — 지금 주소(예: 설정이 열린 /home?my=1)를 그대로 다시 열면
        /// 같은 자리에서 또 죽어 계속 다시 불러오기만 할 수 있다.
        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            adLogger.error("⚠️ 웹 화면 프로세스 종료 — 홈으로 다시 불러옴: \(webView.url?.absoluteString ?? "-", privacy: .public)")
            webView.load(URLRequest(url: URL(string: "https://babyroom.spectrify.kr/home")!))
        }

        // MARK: - WKUIDelegate (Geolocation permission)

        func webView(_ webView: WKWebView,
                     requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                     initiatedByFrame frame: WKFrameInfo,
                     type: WKMediaCaptureType,
                     decisionHandler: @escaping (WKPermissionDecision) -> Void) {
            decisionHandler(.grant)
        }

        @available(iOS 15.0, *)
        func webView(_ webView: WKWebView,
                     requestGeolocationPermissionFor origin: WKSecurityOrigin,
                     initiatedByFrame frame: WKFrameInfo,
                     decisionHandler: @escaping (WKPermissionDecision) -> Void) {
            let status = locationManager.authorizationStatus
            switch status {
            case .notDetermined:
                permissionCompletion = { granted in
                    decisionHandler(granted ? .grant : .deny)
                }
                locationManager.requestWhenInUseAuthorization()
            case .authorizedWhenInUse, .authorizedAlways:
                decisionHandler(.grant)
            default:
                decisionHandler(.deny)
            }
        }

        // MARK: - CLLocationManagerDelegate

        func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
            let status = manager.authorizationStatus
            if status != .notDetermined {
                let granted = (status == .authorizedWhenInUse || status == .authorizedAlways)
                permissionCompletion?(granted)
                permissionCompletion = nil
            }
        }
    }
}
