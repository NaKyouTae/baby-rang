/**
 * 올린 그림을 방 크기에 맞춘다 — 그림 크기는 아무거나 받고, 바닥 칸(또는 벽 폭)에 맞는 픽셀 크기로 줄인다.
 *
 * 앱은 도트 그림을 늘리거나 줄이지 않고 그림 픽셀 그대로 찍는다(isoRoom.ts 의 ART). 그래서 AI 로 뽑은 1024px 그림을
 * 그대로 올리면 방보다 커진다. 여기서 칠해진 부분의 폭을 목표 폭에 맞춰 줄인다(키우지는 않는다).
 *   바닥 가구: 밑면 마름모 폭 = (가로 칸 + 세로 칸) × 32
 *   벽에 거는 것: 칸당 32 + 앞으로 튀어나온 두께
 * 줄일 때는 칸마다 가장 많은 색을 고른다(평균을 내면 도트 경계가 번진다). 칸에 진한 외곽선이 걸쳐 있으면
 * 외곽선 색을 살린다 — 1px 외곽선이 줄이면서 끊기지 않게.
 */

/** 바닥 칸 한 개가 밑면 마름모 폭에 더하는 픽셀(칸 가로 64 의 절반) */
export const FOOT_PX = 32;
/** 바깥 여백(픽셀) */
const PAD = 2;

export async function fitSprite(file: Blob, targetW: number): Promise<{ blob: Blob; w: number; h: number; scaled: boolean }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const src = document.createElement("canvas");
    src.width = w;
    src.height = h;
    const sctx = src.getContext("2d")!;
    sctx.drawImage(img, 0, 0);
    const data = sctx.getImageData(0, 0, w, h).data;
    const opaque = (x: number, y: number) => data[(y * w + x) * 4 + 3] >= 128;

    // 칠해진 부분
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!opaque(x, y)) continue;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
    if (x1 < 0) return { blob: file, w, h, scaled: false };
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    const s = Math.min(1, targetW / bw);
    const ow = Math.max(1, Math.round(bw * s));
    const oh = Math.max(1, Math.round(bh * s));

    const out = document.createElement("canvas");
    out.width = ow + PAD * 2;
    out.height = oh + PAD * 2;
    const octx = out.getContext("2d")!;
    const od = octx.createImageData(out.width, out.height);
    const lum = (i: number) => 0.3 * data[i] + 0.59 * data[i + 1] + 0.11 * data[i + 2];

    for (let oy = 0; oy < oh; oy++) {
      const sy0 = y0 + Math.floor(oy / s);
      const sy1 = Math.max(sy0 + 1, Math.min(y1 + 1, y0 + Math.floor((oy + 1) / s)));
      for (let ox = 0; ox < ow; ox++) {
        const sx0 = x0 + Math.floor(ox / s);
        const sx1 = Math.max(sx0 + 1, Math.min(x1 + 1, x0 + Math.floor((ox + 1) / s)));
        // 칸 안의 칠해진 픽셀을 색(5비트로 묶어)별로 센다
        const bins = new Map<number, { n: number; r: number; g: number; b: number }>();
        let total = 0;
        let solid = 0;
        let darkest = -1;
        let darkN = 0;
        for (let y = sy0; y < sy1; y++) {
          for (let x = sx0; x < sx1; x++) {
            total++;
            const i = (y * w + x) * 4;
            if (data[i + 3] < 128) continue;
            solid++;
            const key = ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3);
            const bin = bins.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
            bin.n++;
            bin.r += data[i];
            bin.g += data[i + 1];
            bin.b += data[i + 2];
            bins.set(key, bin);
            if (darkest < 0 || lum(i) < lum(darkest)) darkest = i;
          }
        }
        // 절반 넘게 비었으면 투명
        if (solid * 2 < total) continue;
        let best = { n: 0, r: 0, g: 0, b: 0 };
        for (const bin of bins.values()) if (bin.n > best.n) best = bin;
        let r = best.r / best.n, g = best.g / best.n, b = best.b / best.n;
        // 진한 외곽선이 칸의 1/5 넘게 걸쳐 있으면 외곽선 색으로
        if (darkest >= 0) {
          const dl = lum(darkest);
          for (let y = sy0; y < sy1; y++)
            for (let x = sx0; x < sx1; x++) {
              const i = (y * w + x) * 4;
              if (data[i + 3] >= 128 && lum(i) < dl + 24) darkN++;
            }
          if (dl < 0.6 * (0.3 * r + 0.59 * g + 0.11 * b) && darkN * 5 >= total) {
            r = data[darkest];
            g = data[darkest + 1];
            b = data[darkest + 2];
          }
        }
        const o = ((oy + PAD) * out.width + ox + PAD) * 4;
        od.data[o] = Math.round(r);
        od.data[o + 1] = Math.round(g);
        od.data[o + 2] = Math.round(b);
        od.data[o + 3] = 255;
      }
    }
    octx.putImageData(od, 0, 0);
    const blob = await new Promise<Blob>((resolve) => out.toBlob((b) => resolve(b!), "image/png"));
    return { blob, w: out.width, h: out.height, scaled: s < 1 };
  } finally {
    URL.revokeObjectURL(url);
  }
}
