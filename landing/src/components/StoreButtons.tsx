'use client';

import { useEffect, useState } from 'react';

const APP_STORE_URL = 'https://apps.apple.com/kr/app/id6761984903';
const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=kr.spectrify.baby_rang';

type Platform = 'ios' | 'android' | 'other';

function detectPlatform(): Platform {
  const ua = navigator.userAgent;
  if (/android/i.test(ua)) return 'android';
  // 아이패드 사파리는 맥으로 자신을 알린다 — 터치가 되면 아이패드로 본다
  if (/iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  return 'other';
}

/** 랜딩에 붙어 온 utm 을 플레이스토어 referrer 로 넘긴다 — 설치가 어느 채널에서 왔는지 플레이 콘솔에서 보인다 */
function playUrl() {
  const params = new URLSearchParams(window.location.search);
  const utm = new URLSearchParams();
  for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content']) {
    const v = params.get(key);
    if (v) utm.set(key, v);
  }
  const referrer = utm.toString();
  return referrer ? `${PLAY_STORE_URL}&referrer=${encodeURIComponent(referrer)}` : PLAY_STORE_URL;
}

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
  }
}

/**
 * 스토어 버튼. 처음에는 둘 다 보여 주고(서버에서는 기기를 모른다),
 * 열린 기기를 알면 그 기기의 스토어 버튼만 크게 보여 준다. PC 에서는 둘 다 둔다.
 */
export default function StoreButtons({ tone = 'dark' }: { tone?: 'dark' | 'light' }) {
  const [platform, setPlatform] = useState<Platform>('other');
  const [play, setPlay] = useState(PLAY_STORE_URL);

  useEffect(() => {
    // 기기·주소는 브라우저에서만 알 수 있다
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPlatform(detectPlatform());
    setPlay(playUrl());
  }, []);

  const track = (store: 'app_store' | 'play_store') => {
    window.gtag?.('event', 'download_click', { store });
  };

  const base =
    'inline-flex h-[56px] min-w-[220px] items-center justify-center gap-[10px] rounded-[12px] px-[24px] text-[17px] font-semibold transition-transform active:scale-[0.98]';
  const solid = tone === 'dark' ? 'bg-ink text-white' : 'bg-white text-ink';
  const outline =
    tone === 'dark' ? 'border border-ink/15 bg-white text-ink' : 'border border-white/40 text-white';

  const ios = (
    <a
      key="ios"
      href={APP_STORE_URL}
      onClick={() => track('app_store')}
      className={`${base} ${platform === 'android' ? outline : solid}`}
    >
      <AppleMark />
      App Store에서 받기
    </a>
  );
  const android = (
    <a
      key="android"
      href={play}
      onClick={() => track('play_store')}
      className={`${base} ${platform === 'android' ? solid : outline}`}
    >
      <PlayMark />
      Google Play에서 받기
    </a>
  );

  return (
    <div className="flex flex-col items-center gap-[10px] sm:flex-row sm:justify-center">
      {platform === 'android' ? [android, ios] : [ios, android]}
    </div>
  );
}

function AppleMark() {
  return (
    <svg width="18" height="22" viewBox="0 0 18 22" fill="currentColor" aria-hidden>
      <path d="M14.94 11.69c-.02-2.4 1.96-3.56 2.05-3.62-1.12-1.63-2.86-1.86-3.47-1.88-1.47-.15-2.88.87-3.63.87-.76 0-1.91-.85-3.14-.83-1.61.02-3.1.94-3.93 2.39-1.68 2.91-.43 7.21 1.2 9.57.8 1.16 1.75 2.45 2.99 2.41 1.2-.05 1.66-.78 3.11-.78 1.45 0 1.86.78 3.13.75 1.29-.02 2.11-1.17 2.9-2.33.92-1.34 1.29-2.64 1.31-2.71-.03-.01-2.51-.96-2.52-3.84zM12.55 4.65c.66-.81 1.11-1.92.99-3.03-.95.04-2.11.64-2.79 1.44-.61.71-1.15 1.85-1.01 2.94 1.07.08 2.15-.54 2.81-1.35z" />
    </svg>
  );
}

function PlayMark() {
  return (
    <svg width="18" height="20" viewBox="0 0 18 20" fill="currentColor" aria-hidden>
      <path d="M1 .6c-.3.3-.5.8-.5 1.4v16c0 .6.2 1.1.5 1.4L10 10 1 .6zm10.1 10.5l2.6 2.6-11 6.3 8.4-8.9zm0-2.2L2.7.3l11 6.3-2.6 2.3zm4.1 4l-2.9-1.7L9.6 10l2.7-2.8 2.9 1.7c.8.5.8 1.6 0 2.1z" />
    </svg>
  );
}
