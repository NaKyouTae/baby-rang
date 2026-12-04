/**
 * 방 연출 — 스타듀밸리 실내의 분위기를 만드는 것들.
 *   아기 발밑 먼지 (가구 그림자는 PixelScreen 의 발자국 그림자, 꾸미기 칸 표시는 isoRoom.ts)
 * 모두 방 픽셀 좌표로 그린다(PixelScreen 의 캔버스가 이미 방 픽셀 격자다).
 */

// ───────────────────────── 발밑 먼지 ─────────────────────────

type Puff = { x: number; y: number; born: number; dx: number };
const PUFF_MS = 500;

/** 기거나 걸을 때 발밑에 이는 작은 먼지. 아기마다 일정 간격으로 하나씩 남기고 서서히 사라진다. */
export class Dust {
  private puffs: Puff[] = [];
  private last = new WeakMap<object, number>();

  /** 움직이는 아기마다 부른다. key 는 아기 객체(간격을 아기마다 따로 잰다). */
  step(key: object, x: number, y: number, now: number, gapMs: number) {
    const t = this.last.get(key) ?? 0;
    if (now - t < gapMs) return;
    this.last.set(key, now);
    const side = Math.random() < 0.5 ? -1 : 1;
    this.puffs.push({ x: x + side * (2 + Math.random() * 2), y: y + 1, born: now, dx: side * 0.004 });
  }

  /** 아직 사라지지 않은 먼지가 있는가 — 있으면 방을 다시 그려야 한다 */
  get active() {
    return this.puffs.length > 0;
  }

  /**
   * art 는 방 픽셀 하나에 도트 몇 개인가(isoRoom 의 ART), ox·oy 는 도트 격자 원점.
   * 먼지 알갱이를 방·아기와 같은 크기의 도트(3도트 → 2도트)로 찍는다.
   */
  draw(ctx: CanvasRenderingContext2D, now: number, art = 1, ox = 0, oy = 0) {
    this.puffs = this.puffs.filter((p) => now - p.born < PUFF_MS);
    const grid = (v: number, o: number) => o + Math.round((v - o) * art) / art;
    for (const p of this.puffs) {
      const t = (now - p.born) / PUFF_MS;
      const size = (t < 0.5 ? 3 : 2) / art;
      const x = grid(p.x + p.dx * (now - p.born) - size / 2, ox);
      const y = grid(p.y - t * 3 - size / 2, oy);
      ctx.fillStyle = `rgba(170,140,105,${(0.55 * (1 - t)).toFixed(3)})`;
      ctx.fillRect(x, y, size, size);
    }
  }
}
