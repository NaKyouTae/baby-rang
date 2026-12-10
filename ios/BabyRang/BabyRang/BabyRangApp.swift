//
//  BabyRangApp.swift
//  BabyRang
//
//  Created by 나규태 on 4/10/26.
//

import GoogleMobileAds
import KakaoSDKAuth
import KakaoSDKCommon
import NaverThirdPartyLogin
import SwiftUI

/// 카카오 네이티브 앱 키.
///
/// 값은 빌드 설정 `KAKAO_NATIVE_APP_KEY` 에서 오고, Info.plist 의 URL 스킴과
/// 이 상수가 **같은 출처**를 읽는다. 둘을 따로 적어두면 어긋났을 때
/// "카카오톡은 열리는데 앱으로 돌아오지 않는" 증상이 나는데, 원인을 찾기 어렵다.
///
/// Debug = 개발 카카오 앱, Release = 운영 카카오 앱.
/// 카카오 회원번호는 앱마다 다르게 발급되므로 섞이면 계정이 갈라진다.
/// 서버도 KAKAO_APP_ID 로 같은 분기를 한다(kakao-native.service.ts).
///
/// 비밀값이 아니다 — 앱 바이너리에 그대로 실려 나가며, 카카오의 보안 경계는
/// 개발자 콘솔에 등록한 번들 ID 다.
private let kakaoNativeAppKey: String = {
    let key = Bundle.main.object(forInfoDictionaryKey: "KakaoNativeAppKey") as? String
    guard let key, !key.isEmpty else {
        // 빌드 설정이 빠진 채로 나가면 로그인만 조용히 안 되고 원인이 안 드러난다.
        // 개발 중에 바로 알아채도록 여기서 멈춘다.
        assertionFailure("KAKAO_NATIVE_APP_KEY 빌드 설정이 비어 있다.")
        return ""
    }
    return key
}()

/// 네이버앱이 인증을 마치고 돌아올 때 쓰는 URL 스킴.
/// Info.plist 의 CFBundleURLSchemes, 네이버 개발자센터의 'iOS URL Scheme' 과 같아야 한다.
private let naverServiceUrlScheme = "babyrangnaver"

/// 네이버 로그인 키. 카카오와 같은 방식으로 빌드 설정에서 읽는다.
///
/// 카카오 키처럼 assertionFailure 로 막지 않는 이유: 네이버 키는 개발자센터에서
/// 발급받아 빌드 설정(NAVER_CONSUMER_KEY/SECRET)에 채워 넣어야 하는데, 비어 있다고
/// 앱 실행을 멈추면 네이버 로그인과 무관한 작업까지 막힌다. 키가 없으면 SDK 초기화를
/// 건너뛰고, 네이버 로그인을 눌렀을 때만 실패한다.
private func naverValue(_ key: String) -> String {
    let value = Bundle.main.object(forInfoDictionaryKey: key) as? String
    guard let value, !value.isEmpty, !value.hasPrefix("$(") else { return "" }
    return value
}

@main
struct BabyRangApp: App {
    init() {
        // 카카오 SDK 는 로그인 요청 전에 반드시 초기화돼 있어야 한다.
        KakaoSDK.initSDK(appKey: kakaoNativeAppKey)

        // 네이버 SDK 초기화. 로그인 요청 때마다 하지 않고 앱 시작에 한 번만 한다.
        let naverKey = naverValue("NaverConsumerKey")
        let naverSecret = naverValue("NaverConsumerSecret")
        if naverKey.isEmpty || naverSecret.isEmpty {
            print("[naver] NAVER_CONSUMER_KEY/SECRET 빌드 설정이 비어 있어 초기화를 건너뛴다.")
        } else if let naver = NaverThirdPartyLoginConnection.getSharedInstance() {
            // 네이버앱이 깔려 있으면 앱으로, 없으면 인앱 웹뷰로 인증한다.
            naver.isNaverAppOauthEnable = true
            naver.isInAppOauthEnable = true
            naver.serviceUrlScheme = naverServiceUrlScheme
            naver.consumerKey = naverKey
            naver.consumerSecret = naverSecret
            naver.appName = "베이비룸"
        }
    }

    @State private var isWebViewLoaded = false
    @State private var minimumElapsed = false
    /// 지난 실행에서 받아 둔 스플래시 홍보 이미지(어드민 시스템 > 스플래시). 없으면 기본 스플래시만 보인다.
    @State private var splashPromo = SplashPromo.current()
    /// 웹이 알려주는 배너 슬롯 위치.
    @StateObject private var adSlot = AdSlotModel()
    /// ATT 응답 + SDK 초기화 완료 여부. 이 전에는 광고를 요청하지 않는다.
    @State private var isAdSDKReady = false
    /// 광고 초기화를 이미 시작했는지. active 전환이 여러 번 와도 한 번만 실행한다.
    @State private var didStartAdSetup = false

    @Environment(\.scenePhase) private var scenePhase

    private var shouldHideSplash: Bool {
        isWebViewLoaded && minimumElapsed
    }

    /// ATT 응답을 받은 뒤 광고 SDK 를 초기화한다. 앱 실행당 한 번만.
    @MainActor
    private func startAdSetupIfNeeded() {
        guard !didStartAdSetup else { return }
        didStartAdSetup = true
        Task {
            await AdConsent.resolveTrackingAuthorization()
            _ = await MobileAds.shared.start()
            isAdSDKReady = true
        }
    }

    var body: some Scene {
        WindowGroup {
            ZStack {
                // safe area 밖(상태바/홈 인디케이터 영역)은 흰색으로 채운다.
                Color.white.ignoresSafeArea()

                // WebView 는 화면 전체(상태바·홈 인디케이터 영역 포함)에 깐다.
                // 하단 광고를 화면 맨 아래에 붙이기 위해서다. safe area 안에 두면 광고 아래에
                // 홈 인디케이터 높이만큼 빈 띠가 남는다.
                // 상태바·홈 인디케이터에 가리면 안 되는 요소는 웹이 env(safe-area-inset-*) 로 비운다.
                // ⚠️ 아래쪽만 무시하면 SwiftUI 가 WebView 를 safe area 기준 가운데에 놓아
                //    위로 몇 pt 내려가고 아래로 그만큼 화면 밖으로 삐져나간다. 사방을 다 무시한다.
                // .container 만 무시해 키보드 영역은 그대로 피한다.
                // 예전에 사방을 무시했을 때 fixed 하단 바가 화면 밖으로 밀렸던 문제는
                // 스크롤뷰 자동 인셋 때문이라 WebView.swift 에서 .never 로 끈다.
                WebView(url: URL(string: "https://babyroom.spectrify.kr/home")!, adSlot: adSlot) {
                    isWebViewLoaded = true
                }
                .ignoresSafeArea(.container)

                // 배너는 웹 하단바가 비워 둔 광고 슬롯 위에 겹쳐 놓는다.
                // WebView 아래에 쌓으면 하단 네비보다 더 아래에 깔려서 보기 나쁘다.
                // 정확한 좌표는 웹이 재서 알려준다(AdSlotModel).
                // WebView 와 같은 좌표계(화면 전체)로 맞춰야 웹이 잰 bottomInset 이 그대로 맞는다.
                BottomBannerSlot(slot: adSlot, canLoad: isAdSDKReady)
                    .ignoresSafeArea(.container)

                SplashView(promo: splashPromo?.image)
                    .ignoresSafeArea()
                    .opacity(shouldHideSplash ? 0 : 1)
                    .allowsHitTesting(!shouldHideSplash)
                    .animation(.easeOut(duration: 0.3), value: shouldHideSplash)
                    .zIndex(10)
            }
            // ATT 요청과 SDK 초기화는 조건부로 사라지지 않는 루트에 붙인다.
            // 배너 쪽에 붙였을 때는 슬롯이 EmptyView 로 접히면서 task 가 아예 실행되지 않았다.
            // SDK 는 start 이전에 들어온 광고 요청을 큐에 담으므로 순서는 안전하다.
            // ATT 프롬프트는 앱이 active 일 때만 뜬다.
            // 실행 직후(.task)에 요청하면 씬이 아직 inactive 라 조용히 무시된다.
            .task {
                if scenePhase == .active { startAdSetupIfNeeded() }
            }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active { startAdSetupIfNeeded() }
            }
            // 카카오톡이 인증을 마치고 kakao{앱키}:// 스킴으로 앱에 돌아오는 지점.
            // 이 처리가 없으면 카카오톡까지는 열리지만 로그인이 끝나지 않는다.
            .onOpenURL { url in
                if AuthApi.isKakaoTalkLoginUrl(url) {
                    _ = AuthController.handleOpenUrl(url: url)
                    return
                }
                // 네이버앱이 babyrangnaver:// 스킴으로 돌아오는 지점.
                // 이 처리가 없으면 네이버앱까지는 열리지만 로그인이 끝나지 않는다.
                if url.scheme == naverServiceUrlScheme {
                    NaverThirdPartyLoginConnection
                        .getSharedInstance()?
                        .receiveAccessToken(url)
                }
            }
            .onAppear {
                // 브랜드 노출 최소 1초 보장. 홍보 이미지가 있으면 볼 틈이 있도록 2초.
                let hasPromo = splashPromo != nil
                DispatchQueue.main.asyncAfter(deadline: .now() + (hasPromo ? 2.0 : 1.0)) {
                    minimumElapsed = true
                }
                if let id = splashPromo?.id { SplashPromo.reportImpression(id: id) }
                // 다음 실행을 위해 새 홍보 목록·이미지를 받아 둔다
                Task { await SplashPromo.refresh() }
                // didCommit이 안 떨어지는 경우(네트워크 오류 등) 대비 강제 dismiss
                DispatchQueue.main.asyncAfter(deadline: .now() + (hasPromo ? 3.0 : 2.0)) {
                    if !isWebViewLoaded {
                        isWebViewLoaded = true
                    }
                }
            }
        }
    }
}

/// WebView 아래에 붙는 하단 배너 슬롯.
///
/// 광고가 실제로 채워지기 전이나 노필일 때는 높이 0 으로 접는다.
/// 빈 띠를 남겨두면 WebView 뷰포트만 줄어들어 레이아웃이 어색해진다.
///
/// AdMob 과 애드핏 중 무엇을 띄울지는 웹이 정한다(slot.network).
private struct BottomBannerSlot: View {
    @ObservedObject var slot: AdSlotModel
    /// ATT 응답 전에는 false. 배너 뷰는 마운트하되 요청만 미룬다.
    let canLoad: Bool

    /// 네트워크별 채움 여부. 하나로 두면 AdMob 이 채워진 상태에서 애드핏으로 바뀌었을 때
    /// 아직 비어 있는 애드핏 배너를 "채워짐"으로 보고 빈 띠를 띄우게 된다.
    @State private var isAdMobLoaded = false
    @State private var isAdFitLoaded = false
    /// 각 네트워크가 한 번이라도 선택됐는지. 선택된 적 없는 네트워크에는 요청을 보내지 않는다.
    /// 쓰지도 않을 광고를 받아 두면 요청 대비 노출률만 떨어진다.
    @State private var didSelectAdMob = false
    @State private var didSelectAdFit = false

    private var isAdFitSelected: Bool { slot.network == AdSlotModel.adfit }

    private var isAdMobVisible: Bool {
        slot.bottomInset != nil && !isAdFitSelected && isAdMobLoaded
    }

    private var isAdFitVisible: Bool {
        slot.bottomInset != nil && isAdFitSelected && isAdFitLoaded
    }

    var body: some View {
        // 두 배너 모두 항상 마운트하고 isHidden 으로만 바꿔 끼운다.
        // - 조건부로 감싸면 EmptyView 로 접히는 순간 붙여둔 modifier 들이 함께 사라져
        //   광고 요청 자체가 일어나지 않는다.
        // - 네트워크가 바뀔 때마다 뷰를 새로 만들면 이미 받아 둔 광고를 버리고 다시 요청하게 되고,
        //   애드핏은 30초 안의 재요청을 오류 5 로 거절한다.
        ZStack(alignment: .bottom) {
            BannerAdView(
                adUnitID: AdConfig.bottomBannerUnitID,
                canLoad: canLoad && didSelectAdMob,
                isBannerHidden: !isAdMobVisible,
                onLoaded: { isAdMobLoaded = true },
                // 실패해도 접지 않는다. 자동 갱신이 노필로 실패해도 SDK 는 이전 광고를 그대로 두는데,
                // 여기서 접으면 갱신 주기마다 배너가 나왔다 사라졌다를 반복한다.
                // 아직 한 번도 못 받았으면 isAdMobLoaded 가 false 라 원래대로 접혀 있다.
                onFailed: {}
            )
            .frame(height: BannerAdView.height)
            .frame(height: isAdMobVisible ? BannerAdView.height : 0)
            .clipped()
            .allowsHitTesting(isAdMobVisible)

            AdFitBannerView(
                clientID: AdConfig.adFitBottomBannerUnitID,
                canLoad: canLoad && didSelectAdFit,
                isBannerHidden: !isAdFitVisible,
                onLoaded: { isAdFitLoaded = true },
                // AdMob 과 같은 이유로 갱신 실패에는 접지 않는다.
                onFailed: {}
            )
            .frame(height: AdFitBannerView.height)
            .frame(height: isAdFitVisible ? AdFitBannerView.height : 0)
            .clipped()
            .allowsHitTesting(isAdFitVisible)
        }
        // 웹 콘텐츠 셸이 화면보다 좁을 수 있다(iPad). 배너를 화면 전체 폭으로 두면
        // 기둥 밖으로 튀어나오므로, 웹이 알려준 슬롯 폭·좌측 위치에 맞춘다.
        .modifier(SlotGeometry(slot: slot))
        .allowsHitTesting(isAdMobVisible || isAdFitVisible)
        // 웹이 배너 자리를 보고하면서 고른 네트워크만 요청을 연다. 이후엔 선택이 바뀌어도 열어 둔다.
        // 기본값(admob)만 보고 미리 열면, 웹이 애드핏을 고른 경우에도 실행 직후 AdMob 요청이 나간다.
        .onChange(of: requestedNetwork, initial: true) { _, network in
            if let network { markSelected(network) }
        }
    }

    /// 웹이 배너 자리를 보고한 상태에서의 네트워크. 자리가 없으면 nil.
    private var requestedNetwork: String? {
        slot.bottomInset != nil ? slot.network : nil
    }

    private func markSelected(_ network: String) {
        if network == AdSlotModel.adfit {
            didSelectAdFit = true
        } else {
            didSelectAdMob = true
        }
    }
}

/// 웹이 보고한 슬롯의 가로 폭·좌우 위치·하단 오프셋에 배너를 정렬한다.
private struct SlotGeometry: ViewModifier {
    @ObservedObject var slot: AdSlotModel

    func body(content: Content) -> some View {
        GeometryReader { proxy in
            content
                .frame(width: slot.width ?? proxy.size.width)
                .padding(.bottom, slot.bottomInset ?? 0)
                // 웹 뷰포트 기준 left 를 그대로 쓴다. WebView 와 이 뷰 모두 화면 전체를
                // 덮어 두 좌표계의 원점이 같다.
                .offset(x: slot.left)
                // 아래(bottom)·왼쪽(leading) 기준 정렬.
                // topLeading 으로 두면 배너가 화면 맨 위로 올라가 상태바를 덮는다.
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
        }
        // 웹 뷰포트가 화면 전체이므로 기준도 화면 전체로 둔다.
        .ignoresSafeArea(.container)
    }
}

private struct SplashView: View {
    /// 스플래시 홍보 이미지. 기본 스플래시에서 바로 바꾸면 깜빡여 보여서 짧게 겹쳐 바꾼다.
    let promo: UIImage?
    @State private var showPromo = false

    var body: some View {
        // Launch Screen storyboard와 동일한 렌더링(scaleAspectFill + clip)을 유지해야
        // 시스템 런치 → SwiftUI splash 전환 시 이미지 크기가 점프하지 않음.
        // 이미지는 overlay 로 얹는다. aspect fill 이미지를 그대로 두면 레이아웃 크기가 화면보다 커지고
        // (iPhone 17 Pro 에서 874pt 화면에 886pt), 같은 ZStack 의 WebView 까지 그만큼 커져
        // 하단이 화면 밖으로 밀린다. 바탕 색이 화면 크기를 정하고 이미지는 그 안에서 채운 뒤 잘린다.
        Color(red: 241 / 255, green: 242 / 255, blue: 244 / 255)
            .overlay(
                Image("baby-rang launch screen_1")
                    .resizable()
                    .aspectRatio(contentMode: .fill)
            )
            .overlay(
                Group {
                    if let promo {
                        Image(uiImage: promo)
                            .resizable()
                            .aspectRatio(contentMode: .fill)
                            .opacity(showPromo ? 1 : 0)
                    }
                }
            )
            .clipped()
            .onAppear {
                guard promo != nil else { return }
                withAnimation(.easeIn(duration: 0.25)) { showPromo = true }
            }
    }
}
