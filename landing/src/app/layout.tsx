import type { Metadata, Viewport } from "next";
import Script from "next/script";
import "./globals.css";

// 도메인을 붙이면 바꾼다
const SITE_URL = "https://baby-rang-landing.vercel.app";
const DESCRIPTION =
  "수유·분유·수면·기저귀를 한 번의 터치로 기록하고, 소아과 진료 때 바로 보여 줄 수 있는 기록 요약까지. 기록할수록 픽셀 아기방에서 아기가 함께 자라는 육아 기록 앱, 베이비룸.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "베이비룸 - 기록할수록 자라는 우리 아기방",
  description: DESCRIPTION,
  applicationName: "베이비룸",
  openGraph: {
    type: "website",
    locale: "ko_KR",
    siteName: "베이비룸",
    title: "베이비룸 - 기록할수록 자라는 우리 아기방",
    description: DESCRIPTION,
    images: [{ url: "/screens/screen-1.webp", width: 621, height: 1344 }],
  },
  // 아이폰 사파리에서 열면 화면 위에 앱스토어 배너를 띄운다
  itunes: { appId: "6761984903" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#ffffff",
};

// 앱(babyroom.spectrify.kr)과 같은 GA 속성에 쌓는다 — 랜딩 → 다운로드 클릭까지 한 곳에서 본다
const GA_ID = "G-WEH6C2JJB9";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <head>
        <link
          rel="stylesheet"
          href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css"
        />
        <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/galmuri@2.40.3/dist/galmuri.css" />
      </head>
      <body>
        {children}
        <Script src={`https://www.googletagmanager.com/gtag/js?id=${GA_ID}`} strategy="afterInteractive" />
        <Script id="ga" strategy="afterInteractive">
          {`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${GA_ID}');`}
        </Script>
      </body>
    </html>
  );
}
