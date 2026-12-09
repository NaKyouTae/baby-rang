'use client';

import { useState } from 'react';
import { CATEGORY_TABS, type CategoryTabId } from './scene';
import Loading from '@/components/Loading';
import { GemIcon } from './icons';

/**
 * 꾸미기 모드 UI.
 *
 * 왼쪽 위에는 가진 보석을 보여 준다. 누르면 보석함으로 간다(꾸미던 방은 그대로 남는다).
 * 오른쪽 위 닫기(X)는 꾸미기를 끝내고(저장하지 않은 게 있으면 묻는다), 그 아래 저장 버튼이 방 배치를 반영한다.
 * 저장해도 꾸미기는 이어 가고, 저장 버튼에 잠깐 '저장됨'이 뜬다.
 * 저장 아래 접기 버튼을 누르면 닫기·저장·펼치기만 남기고 나머지(분류 탭·아이템 시트)를 숨겨 방을 넓게 본다.
 * 메인 방이 아닌 방을 꾸미는 중이면 왼쪽 위 보석 아래에 '메인 방으로' 버튼이 뜬다 — 아이들이 지내고 먼저 보이는 방을 바꾼다.
 * 아직 사지 않은 유료 아이템을 놓으면 아래에 복구하기·구매하기가 뜬다. 구매하기는 모아서 한 번에 사고 방까지 저장한다.
 */

const BOX = 'bg-[#FDFDFE] border border-[#121212] rounded-[4px]';

interface Props {
  onClose: () => void;
  onSave: () => void;
  saving: boolean;
  /** 방금 저장했다 — 저장 버튼에 잠깐 '저장됨'을 띄운다 */
  saved?: boolean;
  /** 고른 탭. 편집 모드에 막 들어왔을 때는 없다. */
  activeTab: CategoryTabId | null;
  onPickTab: (tab: CategoryTabId) => void;
  /** 접을 때 — 열려 있는 아이템 시트를 닫는다 */
  onCollapse: () => void;
  /** 놓았지만 아직 사지 않은 유료 아이템 값의 합. 0 이면 하단 구매 줄을 띄우지 않는다. */
  totalPrice: number;
  /** 편집을 시작할 때의 방으로 되돌린다 */
  onRestore: () => void;
  /** 가진 보석 */
  coins: number;
  onOpenGems: () => void;
  /** 지금 방을 메인 방으로. 이미 메인 방이면 없다. */
  onMakeMain?: () => void;
}

export default function EditChrome({
  onClose,
  onSave,
  saving,
  saved = false,
  activeTab,
  onPickTab,
  onCollapse,
  totalPrice,
  onRestore,
  coins,
  onOpenGems,
  onMakeMain,
}: Props) {
  // 꾸미기 모드에 들어올 때마다 펼친 상태로 시작한다(이 컴포넌트는 꾸미기 중에만 그려진다)
  const [collapsed, setCollapsed] = useState(false);
  const toggle = () => {
    if (!collapsed) onCollapse();
    setCollapsed((v) => !v);
  };
  return (
    <div className="absolute inset-0 pointer-events-none">
      <button
        type="button"
        onClick={onOpenGems}
        disabled={saving}
        aria-label={`보석 ${coins}개, 보석함 열기`}
        className={`${BOX} absolute left-[20px] h-[50px] px-[14px] flex gap-[4px] items-center pointer-events-auto active:translate-y-px disabled:opacity-60`}
        style={{ top: 'calc(var(--safe-area-top) + 20px)' }}
      >
        <GemIcon size={20} />
        <span className="text-[#121212] text-[14px] leading-[1.4] tabular-nums">{coins}</span>
      </button>

      <button
        type="button"
        onClick={onClose}
        disabled={saving}
        aria-label="꾸미기 끝내기"
        className={`${BOX} absolute right-[20px] size-[50px] flex items-center justify-center pointer-events-auto active:translate-y-px disabled:opacity-60`}
        style={{ top: 'calc(var(--safe-area-top) + 20px)' }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icons/close.svg" alt="" width={24} height={24} className="block" />
      </button>

      {onMakeMain && (
        <button
          type="button"
          onClick={onMakeMain}
          disabled={saving}
          aria-label="이 방을 메인 방으로 정하기"
          className={`${BOX} absolute left-[20px] h-[40px] px-[12px] flex items-center pointer-events-auto text-[#121212] text-[14px] leading-[1.4] active:translate-y-px disabled:opacity-60`}
          style={{ top: 'calc(var(--safe-area-top) + 80px)' }}
        >
          메인 방으로
        </button>
      )}

      {/* 저장과 분류 탭 — 아이템이 없는 분류도 전부 띄운다. 폭은 가장 긴 이름(벽지/바닥)에 맞춘다. */}
      <div
        className="absolute right-[20px] w-max min-w-[66px] flex flex-col gap-[10px] items-end pointer-events-auto"
        style={{ top: 'calc(var(--safe-area-top) + 80px)' }}
      >
        <button
          type="button"
          onClick={onSave}
          disabled={saving}
          aria-label="꾸민 방 저장하기"
          className="w-full h-[40px] flex items-center justify-center rounded-[4px] border border-[#121212] bg-[#3078C9] text-white text-[16px] leading-[1.4] active:translate-y-px disabled:opacity-60"
        >
          {saving ? <Loading size={18} label="저장 중" /> : saved ? '저장됨' : '저장'}
        </button>

        <button
          type="button"
          onClick={toggle}
          aria-expanded={!collapsed}
          aria-label={collapsed ? '꾸미기 메뉴 펼치기' : '꾸미기 메뉴 접기'}
          className={`${BOX} w-full h-[40px] flex items-center justify-center text-[#121212] text-[16px] leading-[1.4] active:translate-y-px`}
        >
          {collapsed ? '펼치기' : '접기'}
        </button>

        {!collapsed && CATEGORY_TABS.map((c) => {
          const on = c.id === activeTab;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => onPickTab(c.id)}
              aria-pressed={on}
              className={`${BOX} w-full h-[40px] px-[10px] flex flex-col items-center justify-center text-[#121212] text-[16px] leading-[1.4] text-center whitespace-nowrap active:translate-y-px`}
            >
              {c.label}
            </button>
          );
        })}
      </div>

      {totalPrice > 0 && (
        <div
          className="absolute left-[20px] right-[20px] flex gap-[10px] pointer-events-auto"
          style={{ bottom: 'calc(var(--bottom-nav-space) + 20px)' }}
        >
          <button
            type="button"
            onClick={onRestore}
            disabled={saving}
            className="flex-1 min-w-0 h-[52px] rounded-[4px] border border-[#121212] bg-[#EEF0F1] text-[#121212] text-[16px] leading-none active:translate-y-px disabled:opacity-60"
          >
            복구하기
          </button>
          <button
            type="button"
            onClick={onSave}
            disabled={saving}
            aria-label={`보석 ${totalPrice}개로 구매하기`}
            className="flex-1 min-w-0 h-[52px] flex items-center justify-center gap-[4px] rounded-[4px] border border-[#121212] bg-[#3078C9] text-[#FDFDFE] text-[16px] leading-none active:translate-y-px disabled:opacity-60"
          >
            {saving ? (
              <Loading size={18} label="구매 중" />
            ) : (
              <>
                <GemIcon size={20} />
                <span className="tabular-nums">{totalPrice}</span>
                <span className="ml-[4px]">구매하기</span>
              </>
            )}
          </button>
        </div>
      )}
    </div>
  );
}
