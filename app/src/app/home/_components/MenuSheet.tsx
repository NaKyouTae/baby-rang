'use client';

import BottomSheet from '@/components/BottomSheet';
import MenuPicker from './MenuPicker';
import type { ActionId } from './RoomChrome';

interface Props {
  open: boolean;
  onClose: () => void;
  /** 켜고 끌 때마다 바로 반영된다(저장은 HomeClient 가 알아서) */
  menu: ActionId[];
  onChangeMenu: (next: ActionId[]) => void;
}

/**
 * 방 좌우에 놓을 기록 버튼을 고르는 시트. 홈의 MENU 버튼으로 연다.
 * 닫기는 시트 바깥(방)을 누르면 된다.
 */
export default function MenuSheet({ open, onClose, menu, onChangeMenu }: Props) {
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      variant="sheet"
      ariaLabel="기록 메뉴"
      surfaceClassName="bg-[#FDFDFE] rounded-t-[16px]"
    >
      <div className="pt-[16px] px-[20px] pb-[max(var(--safe-area-bottom),20px)]">
        <div className="w-[36px] h-[4px] bg-[#121212] rounded-full mx-auto" />
        <p className="mt-[16px] text-center text-[#121212] text-[16px] leading-[1.4]">메뉴</p>
        <div className="mt-[16px]">
          <MenuPicker selected={menu} onChange={onChangeMenu} />
        </div>
      </div>
    </BottomSheet>
  );
}
