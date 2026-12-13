//
//  BabyRangWidgetBundle.swift
//  BabyRangWidget
//
//  Created by 나규태 on 7/2/26.
//

import WidgetKit
import SwiftUI

@main
struct BabyRangWidgetBundle: WidgetBundle {
    var body: some Widget {
        BabyRangWidget()       // 홈 화면 — 요약 + 기록 버튼 (아이 여러 명이면 탭으로 넘김)
        BabyRangLockWidget()   // 잠금화면 — 짧은 기록 + 기록 버튼 (아이 선택 구성형)
    }
}
