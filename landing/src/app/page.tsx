import Image from 'next/image';
import StoreButtons from '@/components/StoreButtons';

const APP_URL = 'https://babyroom.spectrify.kr';

/** 기능 소개 — 스토어 스크린샷과 같은 순서·문구 결로 맞춘다 */
const FEATURES = [
  {
    label: '빠른 기록',
    title: '한 번의 터치로 끝나는 기록',
    body: '수유·분유·유축·수면·기저귀·이유식·체온·투약까지. 아기를 안은 채로도 버튼 한 번이면 기록돼요.',
    image: '/screens/screen-3.webp',
    alt: '하루 기록 목록 화면',
  },
  {
    label: '기록 요약',
    title: '소아과에서 바로 보여 주세요',
    body: '최근 24시간·3일·7일 기록을 한 장으로 정리해요. 하루 수유 횟수, 평균 수유 간격, 수면 시간을 진료실에서 바로 꺼내 보세요.',
    image: '/screens/screen-5.webp',
    alt: '기록 요약 화면',
  },
  {
    label: '패턴 · 성장',
    title: '하루 흐름이 한눈에',
    body: '일간·주간 패턴으로 먹고 자는 리듬을 보고, 키·몸무게는 WHO 성장 곡선에 찍어 봐요. 원더윅스로 까다로운 시기도 미리 알 수 있어요.',
    image: '/screens/screen-4.webp',
    alt: '주간 수면 패턴 화면',
  },
  {
    label: '픽셀 아기방',
    title: '기록할수록 자라는 우리 아기방',
    body: '기록하면 픽셀 아기방에서 아기가 함께 자라요. 침대·가구·벽지로 우리 아기만의 방을 꾸며 보세요.',
    image: '/screens/screen-2.webp',
    alt: '아기방 꾸미기 화면',
  },
] as const;

export default function LandingPage() {
  return (
    <main>
      {/* 첫 화면 */}
      <section className="bg-room px-[20px] pt-[56px] pb-[64px] sm:pt-[88px]">
        <div className="mx-auto flex max-w-[1040px] flex-col items-center gap-[48px] lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-col items-center text-center lg:items-start lg:text-left">
            <div className="flex items-center gap-[10px]">
              <Image src="/app-icon.png" alt="" width={44} height={44} className="rounded-[10px]" priority />
              <span className="font-pixel text-[18px]">베이비룸</span>
            </div>
            <h1 className="mt-[28px] text-[36px] leading-[1.25] font-bold tracking-[-0.02em] sm:text-[48px]">
              기록할수록 자라는
              <br />
              <span className="text-brand">우리 아기방</span>
            </h1>
            <p className="mt-[18px] text-[17px] leading-[1.6] text-sub sm:text-[19px]">
              수유·수면·기저귀를 남기면
              <br />
              픽셀 아기방에서 아기가 함께 자라요
            </p>
            <div className="mt-[32px]">
              <StoreButtons />
            </div>
            <p className="mt-[14px] text-[13px] text-mute">무료로 시작해요 · 가족과 함께 기록할 수 있어요</p>
          </div>
          <Image
            src="/screens/screen-1.webp"
            alt="베이비룸 아기방 화면"
            width={621}
            height={1344}
            priority
            className="h-auto w-[280px] rounded-[28px] shadow-[0_24px_60px_rgba(18,18,18,0.12)] sm:w-[320px]"
          />
        </div>
      </section>

      {/* 기능 */}
      <section className="px-[20px] py-[72px] sm:py-[104px]">
        <div className="mx-auto flex max-w-[1040px] flex-col gap-[88px] sm:gap-[120px]">
          {FEATURES.map((f, i) => (
            <div
              key={f.label}
              className={`flex flex-col items-center gap-[36px] lg:flex-row lg:justify-between ${
                i % 2 ? 'lg:flex-row-reverse' : ''
              }`}
            >
              <div className="max-w-[440px] text-center lg:text-left">
                <span className="font-pixel text-[14px] text-brand">{f.label}</span>
                <h2 className="mt-[12px] text-[28px] leading-[1.3] font-bold tracking-[-0.02em] sm:text-[34px]">
                  {f.title}
                </h2>
                <p className="mt-[16px] text-[16px] leading-[1.7] text-sub sm:text-[17px]">{f.body}</p>
              </div>
              <Image
                src={f.image}
                alt={f.alt}
                width={621}
                height={1344}
                className="h-auto w-[260px] rounded-[24px] bg-room shadow-[0_16px_48px_rgba(18,18,18,0.10)] sm:w-[300px]"
              />
            </div>
          ))}
        </div>
      </section>

      {/* 가족 공동 기록 */}
      <section className="bg-room px-[20px] py-[64px]">
        <div className="mx-auto max-w-[720px] text-center">
          <span className="font-pixel text-[14px] text-brand">가족 공동 기록</span>
          <h2 className="mt-[12px] text-[28px] leading-[1.3] font-bold tracking-[-0.02em] sm:text-[34px]">
            엄마·아빠·할머니가 함께
          </h2>
          <p className="mt-[16px] text-[16px] leading-[1.7] text-sub sm:text-[17px]">
            가족을 초대하면 누가 기록해도 모두의 화면에 바로 보여요. 마지막 수유가 언제였는지 더는 묻지 않아도 돼요.
          </p>
        </div>
      </section>

      {/* 마지막 다운로드 */}
      <section className="bg-brand px-[20px] py-[72px] text-white">
        <div className="mx-auto flex max-w-[720px] flex-col items-center text-center">
          <Image src="/app-icon.png" alt="" width={64} height={64} className="rounded-[14px]" />
          <h2 className="mt-[24px] text-[28px] leading-[1.3] font-bold tracking-[-0.02em] sm:text-[34px]">
            오늘 기록부터 시작해 보세요
          </h2>
          <p className="mt-[12px] text-[16px] text-white/80">베이비룸은 무료로 쓸 수 있어요</p>
          <div className="mt-[32px]">
            <StoreButtons tone="light" />
          </div>
        </div>
      </section>

      <footer className="px-[20px] py-[40px] text-[13px] leading-[1.8] text-mute">
        <div className="mx-auto flex max-w-[1040px] flex-col items-center gap-[8px] text-center sm:flex-row sm:justify-between sm:text-left">
          <div>
            <p className="text-ink">ⒸSpectrum</p>
            <p>고객센터 spectrum.mesh@gmail.com</p>
          </div>
          <nav className="flex gap-[16px]">
            <a href={`${APP_URL}/settings/terms`} className="underline-offset-2 hover:underline">
              이용약관
            </a>
            <a href={`${APP_URL}/settings/privacy`} className="underline-offset-2 hover:underline">
              개인정보처리방침
            </a>
            <a href={APP_URL} className="underline-offset-2 hover:underline">
              웹으로 열기
            </a>
          </nav>
        </div>
      </footer>
    </main>
  );
}
