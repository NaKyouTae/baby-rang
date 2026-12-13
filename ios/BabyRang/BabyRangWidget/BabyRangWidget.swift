//
//  BabyRangWidget.swift
//  BabyRangWidget
//
//  홈 화면 위젯 — 아이 이름/디데이 + 마지막 수면·수유·기저귀 경과시간(아기방 화면과 같은 값).
//  미디엄 크기는 아기방 기록 버튼 중 앞의 네 개를 함께 보여 주고, 누르면 바로 기록한다(iOS 17 인터랙티브 위젯).
//  App Group에 저장된 위젯 토큰으로 NestJS API를 직접 호출(최신성 우선).
//  절대 시각만 받아 "~전"은 기기에서 계산 → 새로고침 사이에도 경과시간이 흘러감.
//
//  ⚠️ 위젯 타깃 Signing & Capabilities > App Groups에 group.kr.spectrify.baby-rang 추가 필요.
//     (앱이 이 그룹에 widget.token / widget.apiBase 를 저장하고, 위젯이 읽는다)
//

import WidgetKit
import SwiftUI
import AppIntents

// MARK: - App Group 공유 저장소 (앱의 WidgetShared.swift와 키/그룹ID 동일하게 유지)

private enum WidgetStore {
    static let appGroupId = "group.kr.spectrify.baby-rang"
    private static var defaults: UserDefaults? { UserDefaults(suiteName: appGroupId) }
    static var token: String? { defaults?.string(forKey: "widget.token") }
    static var apiBase: String? { defaults?.string(forKey: "widget.apiBase") }
    /// 앱이 넘겨 둔 빠른 기록 기본값(기저귀 종류·밤잠 시간대 등). 기록할 때 서버로 그대로 보낸다.
    static var quickPrefs: [String: Any] {
        guard let data = defaults?.data(forKey: "widget.quickPrefs"),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { return [:] }
        return obj
    }

    // 탭-페이징 상태: 현재 선택된 아이 + 전체 아이 순서(다음 아이 계산용)
    static var selectedChildId: String? {
        get { defaults?.string(forKey: "widget.selectedChildId") }
        set { defaults?.set(newValue, forKey: "widget.selectedChildId") }
    }
    static var childOrder: [String] {
        get { defaults?.stringArray(forKey: "widget.childOrder") ?? [] }
        set { defaults?.set(newValue, forKey: "widget.childOrder") }
    }

    /// 마지막으로 받은 아이 목록(id·이름). 잠금화면 위젯의 아이 고르기가 서버를 부르지 않고 바로 쓴다.
    static var children: [(id: String, name: String)] {
        get {
            (defaults?.array(forKey: "widget.children") as? [[String: String]] ?? [])
                .compactMap { d in d["id"].map { ($0, d["name"] ?? "아이") } }
        }
        set { defaults?.set(newValue.map { ["id": $0.id, "name": $0.name] }, forKey: "widget.children") }
    }

    /// 기록 버튼 응답에 실려 온 새 요약. 버튼을 누른 직후의 다시 그리기는 서버에 또 묻지 않고 이걸 쓴다.
    static func saveQuickSummary(_ data: Data, childId: String) {
        defaults?.set(data, forKey: "widget.quickSummary")
        defaults?.set(childId, forKey: "widget.quickSummaryChild")
        defaults?.set(Date().timeIntervalSince1970, forKey: "widget.quickSummaryAt")
    }

    /// 방금(20초 안) 받은 그 아이의 요약
    static func freshQuickSummary(childId: String?) -> Data? {
        guard let d = defaults,
              let data = d.data(forKey: "widget.quickSummary"),
              Date().timeIntervalSince1970 - d.double(forKey: "widget.quickSummaryAt") < 20
        else { return nil }
        if let childId, childId != d.string(forKey: "widget.quickSummaryChild") { return nil }
        return data
    }
}

// MARK: - 탭 시 다음 아이로 넘기는 App Intent (iOS 17+)

struct NextChildIntent: AppIntent {
    static var title: LocalizedStringResource = "다음 아이 보기"
    func perform() async throws -> some IntentResult {
        let order = WidgetStore.childOrder
        guard order.count > 1 else { return .result() }
        let current = WidgetStore.selectedChildId ?? order.first
        let idx = current.flatMap { order.firstIndex(of: $0) } ?? 0
        WidgetStore.selectedChildId = order[(idx + 1) % order.count]
        return .result()   // perform 완료 후 WidgetKit이 타임라인을 자동 갱신
    }
}

// MARK: - 기록 버튼을 누르면 바로 기록하는 App Intent (iOS 17+)

struct QuickRecordIntent: AppIntent {
    static var title: LocalizedStringResource = "바로 기록"
    // 단축어 앱 목록에는 띄우지 않는다 — 위젯 버튼 전용
    static var isDiscoverable: Bool = false

    @Parameter(title: "기록") var action: String
    @Parameter(title: "아이") var childId: String

    init() {}
    init(action: String, childId: String) {
        self.action = action
        self.childId = childId
    }

    func perform() async throws -> some IntentResult {
        await WidgetAPI.quickRecord(action: action, childId: childId)
        return .result()   // perform 완료 후 WidgetKit이 타임라인을 다시 받아 '방금 전'으로 그린다
    }
}

/// 위젯의 새로고침 버튼 — 할 일은 없고, 끝나면 WidgetKit 이 타임라인을 다시 받아 서버 값으로 그린다
struct RefreshWidgetIntent: AppIntent {
    static var title: LocalizedStringResource = "위젯 새로고침"
    static var isDiscoverable: Bool = false
    func perform() async throws -> some IntentResult { .result() }
}

/// 아기방 기록 버튼 — 앱 RoomChrome 의 MENU_OPTIONS 와 같은 id·이름
enum QuickAction {
    static let label: [String: String] = [
        "formula": "분유수유",
        "breast": "모유수유",
        "pumped": "유축수유",
        "pumping": "유축",
        "babyfood": "이유식",
        "sleep": "수면",
        "diaper": "기저귀",
    ]
    /// 버튼을 고른 적 없을 때 앱이 보여 주는 앞의 네 개(DEFAULT_MENU)
    static let fallback = ["pumping", "pumped", "diaper", "breast"]
    /// 버튼 이름 — 진행 중인 수면이 있으면 수면 버튼은 '수면종료'
    static func title(_ action: String, canEndSleep: Bool) -> String {
        action == "sleep" && canEndSleep ? "수면종료" : (label[action] ?? action)
    }
}

// MARK: - Model

struct BabySummary {
    var childId: String = ""
    var childName: String
    var birthDate: Date?
    var lastFeedingAt: Date?
    var lastSleepAt: Date?
    var lastDiaperAt: Date?
    var pageIndex: Int = 0
    var pageCount: Int = 1
    /// 위젯 기록 버튼 네 개(아기방 기록 버튼의 앞 네 개)
    var quickActions: [String] = QuickAction.fallback
    /// 진행 중인 수면이 있어 수면 버튼이 '수면종료'가 되는가
    var canEndSleep: Bool = false
}

struct BabyEntry: TimelineEntry {
    let date: Date
    let state: EntryState
}

enum EntryState {
    case loggedOut          // 토큰 없음(미로그인)
    case noChild            // 로그인했지만 등록된 아이 없음
    case summary(BabySummary)
}

// MARK: - API

private struct ChildDTO: Decodable {
    let id: String
    let name: String
}

private struct SummaryDTO: Decodable {
    let childId: String
    let childName: String
    let birthDate: String?      // YYYY-MM-DD
    let lastFeedingAt: String?
    let lastSleepAt: String?
    let lastDiaperAt: String?
    let children: [ChildDTO]?   // 구버전 백엔드 호환 — 없으면 단일 아이로 동작
    let quickActions: [String]? // 구버전 백엔드엔 없다
    let canEndSleep: Bool?
}

private struct QuickResultDTO: Decodable {
    let summary: SummaryDTO?
}

private enum WidgetAPI {
    // childIdOverride: 잠금화면(구성형)은 인텐트로 지정된 아이,
    // 없으면 홈(탭 페이징)의 저장된 선택 아이 사용.
    static func fetchSummary(childIdOverride: String? = nil) async -> EntryState {
        guard let token = WidgetStore.token,
              let base = WidgetStore.apiBase,
              var comps = URLComponents(string: "\(base)/growth-records/widget-summary")
        else { return .loggedOut }

        let cid = childIdOverride ?? WidgetStore.selectedChildId
        // 기록 버튼을 누른 직후면 그 응답의 요약으로 바로 그린다(서버를 두 번 다녀오지 않게)
        if let data = WidgetStore.freshQuickSummary(childId: cid),
           let dto = try? JSONDecoder().decode(SummaryDTO.self, from: data) {
            return state(from: dto)
        }
        if let cid {
            comps.queryItems = [URLQueryItem(name: "childId", value: cid)]
        }
        guard let url = comps.url else { return .loggedOut }

        var req = URLRequest(url: url)
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.cachePolicy = .reloadIgnoringLocalCacheData
        req.timeoutInterval = 15

        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            if let http = resp as? HTTPURLResponse, http.statusCode == 401 {
                return .loggedOut
            }
            // 아이가 없으면 백엔드가 null 반환 → 빈 body
            if data.isEmpty || (String(data: data, encoding: .utf8) == "null") {
                WidgetStore.childOrder = []
                return .noChild
            }
            let dto = try JSONDecoder().decode(SummaryDTO.self, from: data)
            return state(from: dto)
        } catch {
            return .loggedOut
        }
    }

    private static func state(from dto: SummaryDTO) -> EntryState {
        // 다음-아이 계산을 위해 순서 저장, 현재 아이의 페이지 인덱스 계산
        let order = (dto.children ?? []).map { $0.id }
        WidgetStore.childOrder = order
        if let children = dto.children {
            WidgetStore.children = children.map { (id: $0.id, name: $0.name) }
        }
        let idx = order.firstIndex(of: dto.childId) ?? 0
        let actions = (dto.quickActions ?? []).filter { QuickAction.label[$0] != nil }
        return .summary(BabySummary(
            childId: dto.childId,
            childName: dto.childName,
            birthDate: parseDate(dto.birthDate),
            lastFeedingAt: parseISO(dto.lastFeedingAt),
            lastSleepAt: parseISO(dto.lastSleepAt),
            lastDiaperAt: parseISO(dto.lastDiaperAt),
            pageIndex: idx,
            pageCount: max(order.count, 1),
            quickActions: actions.isEmpty ? QuickAction.fallback : actions,
            canEndSleep: dto.canEndSleep ?? false
        ))
    }

    /// 위젯 기록 버튼 — 아기방에서 누른 것과 같이 지금 시각·기본값으로 기록한다.
    /// 실패해도 위젯은 다음 갱신 때 서버 값으로 다시 그려진다.
    static func quickRecord(action: String, childId: String) async {
        guard let token = WidgetStore.token,
              let base = WidgetStore.apiBase,
              let url = URL(string: "\(base)/growth-records/widget-quick")
        else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.timeoutInterval = 15
        let body: [String: Any] = [
            "childId": childId,
            "action": action,
            "prefs": WidgetStore.quickPrefs,
        ]
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              // 객체가 아닌 값을 JSONSerialization 에 넣으면 Swift 오류가 아니라 예외로 죽는다
              let summary = obj["summary"] as? [String: Any],
              let summaryData = try? JSONSerialization.data(withJSONObject: summary)
        else { return }
        WidgetStore.saveQuickSummary(summaryData, childId: childId)
    }

    private static let iso: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()
    private static let isoNoFrac = ISO8601DateFormatter()

    static func parseISO(_ s: String?) -> Date? {
        guard let s else { return nil }
        return iso.date(from: s) ?? isoNoFrac.date(from: s)
    }

    static func parseDate(_ s: String?) -> Date? {
        guard let s else { return nil }
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        f.timeZone = TimeZone(identifier: "Asia/Seoul")
        return f.date(from: s)
    }
}

// MARK: - 잠금화면 위젯의 아이 고르기 (위젯마다 다른 아이를 볼 수 있다)

struct ChildEntity: AppEntity {
    let id: String
    let name: String

    static var typeDisplayRepresentation: TypeDisplayRepresentation = "아이"
    static var defaultQuery = ChildQuery()
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }
}

/// 아이 목록은 위젯·앱이 받아 둔 것을 쓴다. 고르기 화면·타임라인이 네트워크를 기다리지 않게.
/// 아직 받아 둔 게 없을 때만 서버에서 한 번 받는다.
struct ChildQuery: EntityQuery {
    private func all() async -> [ChildEntity] {
        if WidgetStore.children.isEmpty { _ = await WidgetAPI.fetchSummary() }
        return WidgetStore.children.map { ChildEntity(id: $0.id, name: $0.name) }
    }
    func entities(for identifiers: [String]) async throws -> [ChildEntity] {
        let known = Dictionary(WidgetStore.children.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a })
        // 목록에 없어도(아직 못 받음) 고른 값을 버리지 않는다 — 이름만 모를 뿐 기록은 그 아이 것으로 보인다
        return identifiers.map { ChildEntity(id: $0, name: known[$0] ?? "아이") }
    }
    func suggestedEntities() async throws -> [ChildEntity] { await all() }
    func defaultResult() async -> ChildEntity? { nil }   // 고르지 않으면 앱에서 보던 아이를 따른다
}

struct SelectChildIntent: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "아이 선택"
    static var description = IntentDescription("잠금화면 위젯에 보여 줄 아이를 고릅니다.")

    @Parameter(title: "아이")
    var child: ChildEntity?
}

// MARK: - Timeline Provider

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> BabyEntry {
        BabyEntry(date: Date(), state: .summary(BabySummary(
            childName: "우리 아기", birthDate: Date(),
            lastFeedingAt: Date().addingTimeInterval(-3600),
            lastSleepAt: Date().addingTimeInterval(-1800),
            lastDiaperAt: Date().addingTimeInterval(-7200))))
    }

    func getSnapshot(in context: Context, completion: @escaping (BabyEntry) -> Void) {
        Task {
            let state = await WidgetAPI.fetchSummary()
            completion(BabyEntry(date: Date(), state: state))
        }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<BabyEntry>) -> Void) {
        Task {
            let state = await WidgetAPI.fetchSummary()
            completion(minuteTimeline(state))
        }
    }
}

/// 서버 값은 그대로 두고 1분마다 '~분 전'만 다시 그리는 항목을 30분치 만든다(네트워크 없음).
/// 서버는 15분 뒤 다시 묻는다(iOS가 예산 내에서 조정 — 실제 간격은 더 길 수 있음).
/// 기록 버튼·앱의 기록 저장은 그와 상관없이 바로 다시 그린다.
private func minuteTimeline(_ state: EntryState) -> Timeline<BabyEntry> {
    let now = Date()
    let start = Calendar.current.dateInterval(of: .minute, for: now)?.start ?? now
    let entries = [BabyEntry(date: now, state: state)] + (1...30).map { i in
        BabyEntry(date: start.addingTimeInterval(Double(i) * 60), state: state)
    }
    let next = now.addingTimeInterval(15 * 60)
    return Timeline(entries: entries, policy: .after(next))
}

// MARK: - Relative time (KO)

// 앱 formatElapsed(useLastRecords.ts)와 같은 표기 — 일 단위로 묶지 않고 시간을 그대로 쌓는다
private func agoText(_ date: Date?, now: Date) -> String {
    guard let date else { return "기록 없음" }
    let mins = max(0, Int(now.timeIntervalSince(date))) / 60
    if mins < 1 { return "방금 전" }
    if mins < 60 { return "\(mins)분 전" }
    let h = mins / 60, m = mins % 60
    return m == 0 ? "\(h)시간 전" : "\(h)시간 \(m)분 전"
}

// 앱(app/src/lib/childAge.ts)과 동일 규칙:
// - KST(Asia/Seoul) 달력일 기준으로 비교
// - 태어난 날이 1일째 → 출생일 당일 = D+1
private let kstCalendar: Calendar = {
    var cal = Calendar(identifier: .gregorian)
    cal.timeZone = TimeZone(identifier: "Asia/Seoul") ?? cal.timeZone
    return cal
}()

private func ddayText(_ birth: Date?, now: Date) -> String {
    guard let birth else { return "" }
    let cal = kstCalendar
    let b = cal.startOfDay(for: birth)
    let n = cal.startOfDay(for: now)
    let raw = cal.dateComponents([.day], from: b, to: n).day ?? 0
    let days = max(1, raw + 1)
    return "D+\(days)"
}

// MARK: - View

// 베이비룸 브랜드 팔레트 (globals.css / colors.ts 기준)
private extension Color {
    static let brand = Color(red: 48 / 255, green: 120 / 255, blue: 201 / 255)   // #3078C9
    static let ink   = Color(red: 18 / 255, green: 18 / 255, blue: 18 / 255)     // #121212
    static let sub   = Color(red: 128 / 255, green: 137 / 255, blue: 145 / 255)  // #808991
}

/// 홈 화면 위젯(중간 크기) — 왼쪽 요약 + 오른쪽 기록 버튼 2×2
struct BabyRangWidgetEntryView: View {
    var entry: BabyEntry

    // 세 행은 항상 같은 크기. 오른쪽에 기록 버튼이 들어가 요약 폭이 좁다.
    private let homeFontSize: CGFloat = 13

    @ViewBuilder
    var body: some View {
        switch entry.state {
        case .loggedOut:
            centered("로그인 필요")
        case .noChild:
            centered("아이 등록 필요")
        case .summary(let s):
            HStack(spacing: 12) {
                summaryView(s)
                quickGrid(s)
                    .frame(width: 148)
            }
        }
    }

    private func centered(_ text: String) -> some View {
        VStack {
            Text("베이비룸").font(.caption2).foregroundStyle(Color.sub)
            Spacer()
            Text(text).font(.footnote).foregroundStyle(Color.sub)
            Spacer()
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    // 기록 버튼 2×2 — 아기방 기록 버튼의 앞 네 개
    private func quickGrid(_ s: BabySummary) -> some View {
        let actions = Array(s.quickActions.prefix(4))
        return Grid(horizontalSpacing: 6, verticalSpacing: 6) {
            ForEach(0..<2, id: \.self) { row in
                GridRow {
                    ForEach(0..<2, id: \.self) { col in
                        let i = row * 2 + col
                        if i < actions.count {
                            quickButton(actions[i], s)
                        } else {
                            Color.clear
                        }
                    }
                }
            }
        }
    }

    private func quickButton(_ action: String, _ s: BabySummary) -> some View {
        let label = QuickAction.title(action, canEndSleep: s.canEndSleep)
        return Button(intent: QuickRecordIntent(action: action, childId: s.childId)) {
            VStack(spacing: 3) {
                Image("act_\(action)")
                    .resizable()
                    .scaledToFit()
                    .frame(width: 26, height: 26)
                Text(label)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(Color.ink)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                    .invalidatableContent()
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(
                RoundedRectangle(cornerRadius: 8)
                    .fill(Color.brand.opacity(0.08))
            )
            .overlay(
                RoundedRectangle(cornerRadius: 8)
                    .stroke(Color.brand.opacity(0.18), lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(label) 기록")
    }

    // MARK: 요약 — 심플 & 브랜드 컬러, 정중앙 로고 워터마크
    private func summaryView(_ s: BabySummary) -> some View {
        let now = entry.date
        return ZStack {
            // 정중앙 로고 워터마크 (아주 옅게 — 텍스트 가독성 유지)
            Image("WidgetLogo")
                .resizable()
                .scaledToFit()
                .frame(width: 90, height: 90)
                .opacity(0.20)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .center)

            VStack(alignment: .leading, spacing: 0) {
                // 헤더: 이름 + 디데이 (세로 중앙 정렬)
                HStack(alignment: .center, spacing: 6) {
                    Text(s.childName)
                        .font(.headline.weight(.bold))
                        .foregroundStyle(Color.ink)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                    Spacer(minLength: 4)
                    Text(ddayText(s.birthDate, now: now))
                        .font(.caption2.weight(.bold))
                        .foregroundStyle(Color.brand)
                        .padding(.horizontal, 8).padding(.vertical, 3)
                        .background(Capsule().fill(Color.brand.opacity(0.12)))
                    // 새로고침 — 다른 기기에서 남긴 기록·바꾼 버튼 구성을 바로 받아 온다
                    Button(intent: RefreshWidgetIntent()) {
                        Image(systemName: "arrow.clockwise")
                            .font(.system(size: 10, weight: .bold))
                            .foregroundStyle(Color.brand)
                            .frame(width: 20, height: 20)
                            .background(Circle().fill(Color.brand.opacity(0.12)))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("새로고침")
                }
                Spacer(minLength: 10)
                // 값 텍스트는 모두 동일 고정 크기(자동축소 없음)
                // 아기방 화면과 같은 순서·이름
                VStack(spacing: 10) {
                    row("수면", agoText(s.lastSleepAt, now: now))
                    row("수유", agoText(s.lastFeedingAt, now: now))
                    row("기저귀", agoText(s.lastDiaperAt, now: now))
                }
                // 아이가 여러 명이면 하단에 페이지 점 + 다음 버튼(탭)
                if s.pageCount > 1 {
                    Spacer(minLength: 6)
                    pageFooter(s)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
    }

    // 여러 아이 페이징 — 점 인디케이터 + 탭하면 다음 아이(App Intent)
    private func pageFooter(_ s: BabySummary) -> some View {
        HStack(spacing: 6) {
            HStack(spacing: 4) {
                ForEach(0..<s.pageCount, id: \.self) { i in
                    Circle()
                        .fill(i == s.pageIndex ? Color.brand : Color.brand.opacity(0.25))
                        .frame(width: 5, height: 5)
                }
            }
            Spacer()
            Button(intent: NextChildIntent()) {
                Image(systemName: "chevron.right")
                    .font(.system(size: 11, weight: .bold))
                    .foregroundStyle(Color.brand)
                    .padding(5)
                    .background(Circle().fill(Color.brand.opacity(0.12)))
            }
            .buttonStyle(.plain)
        }
    }

    private func row(_ label: String, _ value: String) -> some View {
        HStack(spacing: 4) {
            Text(label)
                .font(.system(size: homeFontSize))
                .foregroundStyle(Color.sub)
            Spacer(minLength: 2)
            Text(value)
                .font(.system(size: homeFontSize, weight: .semibold))
                .monospacedDigit()
                .foregroundStyle(Color.ink)
                .lineLimit(1)
                // 버튼을 누르면 새 값이 올 때까지 시스템이 '갱신 중'으로 흐리게 보여 준다
                .invalidatableContent()
        }
    }
}

// MARK: - Widget

struct BabyRangWidget: Widget {
    let kind = "BabyRangWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: Provider()) { entry in
            if #available(iOS 17.0, *) {
                BabyRangWidgetEntryView(entry: entry)
                    .containerBackground(.background, for: .widget)
            } else {
                BabyRangWidgetEntryView(entry: entry)
                    .padding()
            }
        }
        .configurationDisplayName("베이비룸")
        .description("마지막 수면·수유·기저귀 시간을 보여주고, 버튼으로 바로 기록합니다. (아이 여러 명이면 탭으로 전환)")
        .supportedFamilies([.systemMedium])   // 홈 화면 — 기록 버튼이 들어가는 중간 크기만
    }
}



/// 잠금화면 — 위젯마다 고른 아이. 고르지 않았으면 홈 위젯과 같이 앱에서 보던 아이.
struct LockProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> BabyEntry {
        BabyEntry(date: Date(), state: .summary(BabySummary(
            childName: "우리 아기", birthDate: Date(),
            lastFeedingAt: Date().addingTimeInterval(-3600),
            lastSleepAt: Date().addingTimeInterval(-1800),
            lastDiaperAt: Date().addingTimeInterval(-7200))))
    }

    func snapshot(for configuration: SelectChildIntent, in context: Context) async -> BabyEntry {
        BabyEntry(date: Date(), state: await WidgetAPI.fetchSummary(childIdOverride: configuration.child?.id))
    }

    func timeline(for configuration: SelectChildIntent, in context: Context) async -> Timeline<BabyEntry> {
        minuteTimeline(await WidgetAPI.fetchSummary(childIdOverride: configuration.child?.id))
    }
}

// MARK: - 잠금화면 위젯 — 이름·D+ 와 마지막 수면·수유·기저귀(버튼 없음)

/// 경과 시간은 아기방과 같은 '몇 시간 몇 분 전' 표기다. 타임라인이 1분마다 항목을 갖고 있어 분 단위로 흐른다.
/// (시스템 상대 시각 Text(style: .relative)는 위젯 언어가 영어라 영어로 나와서 쓰지 않는다)
struct LockSummaryView: View {
    var entry: BabyEntry

    var body: some View {
        switch entry.state {
        case .loggedOut:
            Text("로그인 필요").font(.caption2)
        case .noChild:
            Text("아이 등록 필요").font(.caption2)
        case .summary(let s):
            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 4) {
                    Text(s.childName)
                        .font(.caption2.weight(.bold))
                        .lineLimit(1)
                    Spacer(minLength: 4)
                    Text(ddayText(s.birthDate, now: entry.date))
                        .font(.caption2.weight(.semibold))
                }
                // 아기방 화면과 같은 순서·이름
                row("수면", agoText(s.lastSleepAt, now: entry.date))
                row("수유", agoText(s.lastFeedingAt, now: entry.date))
                row("기저귀", agoText(s.lastDiaperAt, now: entry.date))
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        }
    }

    // 잠금화면은 단색 렌더링 — 색 지정 없이 시스템 틴트에 맡긴다.
    private func row(_ label: String, _ value: String) -> some View {
        HStack(spacing: 4) {
            Text(label).font(.caption2)
            Spacer(minLength: 4)
            Text(value)
                .font(.caption2.weight(.semibold))
                .monospacedDigit()
                .lineLimit(1)
        }
    }
}

// 위젯을 길게 눌러 아이를 고른다 — 아이마다 하나씩 올려 둘 수 있다.
struct BabyRangLockWidget: Widget {
    let kind = "BabyRangLockWidget"

    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: kind, intent: SelectChildIntent.self, provider: LockProvider()) { entry in
            LockSummaryView(entry: entry)
                .containerBackground(.clear, for: .widget)
        }
        .configurationDisplayName("베이비룸")
        .description("마지막 수면·수유·기저귀 시간을 보여줍니다. 길게 눌러 아이를 고를 수 있어요(아이마다 하나씩 올려 두세요).")
        .supportedFamilies([.accessoryRectangular])
    }
}
