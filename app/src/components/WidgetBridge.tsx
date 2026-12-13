'use client';

import { useEffect } from 'react';
import { syncWidget } from '@/lib/widgetBridge';

/**
 * 네이티브 래퍼(iOS WKWebView / Android) 안에서 앱이 뜰 때 위젯에 로그인 정보와 기록 기본값을 넘긴다.
 * 일반 브라우저에서는 아무 일도 하지 않는다.
 */
export default function WidgetBridge() {
  useEffect(() => {
    void syncWidget();
  }, []);

  return null;
}
