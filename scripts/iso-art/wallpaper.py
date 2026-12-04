#!/usr/bin/env python3
"""
AI 로 뽑은 벽지 시안을 베이비룸 도트 무늬(벽에 1:1 로 까는 이음매 없는 타일)로 바꾼다.

  python3 scripts/iso-art/wallpaper.py <시안.png> <도트 크기> [색 수]
    → ~/Downloads/베이비룸 도트 그림/<시안 이름>.png

시안은 도트 그림을 크게 늘리고 흐리게 만든 모양이라 그대로 줄이면 선이 끊기고 색이 번진다. 그래서
  1) 도트 크기(시안 픽셀 몇 개가 도트 하나인가)로 칸을 나누고, 칸 가운데의 중앙값 색을 하나 집는다.
  2) 색을 몇 개로 줄여(k-means) 번진 중간색을 없앤다.
  3) 무늬가 되풀이되는 간격을 찾아, 가장자리가 무늬를 자르지 않는 자리에서 간격의 정수배만큼 잘라 낸다
     — 바탕(세로 줄무늬면 열마다의 바탕색, 아니면 한 색)만 지나는 줄에서 자르므로 이어 붙여도 이음매가 없다.
벽 무늬 한 픽셀 = 그림 픽셀 하나(앱 isoRoom.ts 의 ART). 벽 높이는 그림 256px, 벽 한 칸 폭은 32px 이다.
무지 벽지(한 색)는 16×16 한 색으로 낸다.
"""
import os
import sys

import numpy as np
from PIL import Image

OUT = os.environ.get('ISO_ART_OUT', os.path.expanduser('~/Downloads/베이비룸 도트 그림'))
MAX_PX = 512  # 서버 storage.service 의 SPRITE_MAX_PX


def sample(a, dot):
    """도트 칸마다 가운데 절반 영역의 중앙값 색"""
    h, w = a.shape[:2]
    H, W = int(h // dot), int(w // dot)
    out = np.zeros((H, W, 3), np.uint8)
    q = dot / 4
    for y in range(H):
        y0, y1 = int(y * dot + q), max(int(y * dot + q) + 1, int((y + 1) * dot - q))
        for x in range(W):
            x0, x1 = int(x * dot + q), max(int(x * dot + q) + 1, int((x + 1) * dot - q))
            out[y, x] = np.median(a[y0:y1, x0:x1].reshape(-1, 3), axis=0)
    return out


def quantize(img, k):
    """
    k-means 로 색을 k 개로. 시작 색은 가장 흔한 색(바탕)에서 출발해 지금까지 고른 색과 가장 먼 색을 차례로 고른다
    — 흔한 색부터 고르면 바탕의 미세한 얼룩이 자리를 다 차지해 드문 무늬 색(보라·초록 별)이 사라진다.
    끝나고 거의 같은 색(얼룩)은 하나로 합친다.
    """
    px = img.reshape(-1, 3).astype(float)
    cols, counts = np.unique(px, axis=0, return_counts=True)
    # 너무 드문 색(번진 가장자리)은 시작 색 후보에서 뺀다
    cand = cols[counts >= max(3, counts.max() * 0.0005)]
    centers = [cols[counts.argmax()]]
    for _ in range(k - 1):
        d = np.min([((cand - c) ** 2).sum(1) for c in centers], axis=0)
        centers.append(cand[d.argmax()])
    centers = np.array(centers)
    for _ in range(15):
        d = ((px[:, None, :] - centers[None]) ** 2).sum(-1)
        lab = d.argmin(1)
        for i in range(len(centers)):
            m = lab == i
            if m.any():
                centers[i] = px[m].mean(0)
    out = centers.round()
    # 거의 같은 색은 많은 쪽으로 합친다
    n = np.bincount(lab, minlength=len(out))
    for i in np.argsort(n):
        for j in np.argsort(-n):
            if i != j and n[j] >= n[i] and ((out[i] - out[j]) ** 2).sum() < 14 ** 2:
                out[i] = out[j]
                break
    return out.astype(np.uint8)[lab].reshape(img.shape)


def period(sig, lo, hi):
    """1차원 신호가 되풀이되는 간격(lo~hi). 자기상관이 가장 큰 곳."""
    s = sig - sig.mean()
    best, bp = -1e18, lo
    for p in range(lo, min(hi, len(s) // 2) + 1):
        c = (s[:-p] * s[p:]).mean()
        if c > best:
            best, bp = c, p
    return bp


def period2d(mask, axis, lo, hi):
    """무늬 자리(mask)가 axis 방향으로 되풀이되는 간격 — 엇갈려 놓인 무늬(벽돌 배치)도 한 벌 전체를 찾는다"""
    m = mask.astype(float) - mask.mean()
    n = m.shape[axis]
    best, bp = -1e18, lo
    for p in range(lo, min(hi, n // 2) + 1):
        a = m[p:] if axis == 0 else m[:, p:]
        b = m[:-p] if axis == 0 else m[:, :-p]
        c = (a * b).mean()
        if c > best * 1.02:  # 거의 같으면 짧은 간격
            best, bp = c, p
    return bp


def mode_color(arr):
    cols, counts = np.unique(arr.reshape(-1, 3), axis=0, return_counts=True)
    return cols[counts.argmax()]


def seamless(img):
    h, w = img.shape[:2]
    # 바탕 — 열마다 가장 흔한 색. 세로 줄무늬면 열마다 다르고, 아니면 모두 같은 색이다.
    bg = np.stack([mode_color(img[:, x]) for x in range(w)])
    stripes = len({tuple(c) for c in bg}) > 1
    if stripes:
        # 줄무늬 — 바탕색끼리 섞여 들쭉날쭉한 줄 가장자리를 열마다 한 색으로 곧게 편다(무늬 색은 그대로)
        pal = np.array(sorted({tuple(c) for c in bg}))
        on_bg = (img[:, :, None, :] == pal[None, None]).all(-1).any(-1)
        img = np.where(on_bg[..., None], bg[None], img)
    motif = (img != bg[None]).any(-1)
    # 가로 간격 — 줄무늬면 바탕 열 색, 아니면 무늬 분포로 찾는다
    if stripes:
        px = period(bg.astype(float).sum(1), 6, w // 2)
    else:
        px = period2d(motif, 1, 6, w // 2)
    py = period2d(motif, 0, 6, h // 2)
    # 바탕만 지나는 열·행(무늬를 자르지 않는 자리)
    free_x = ~motif.any(0)
    free_y = ~motif.any(1)

    def cut(free, p, n, limit, wrap_ok):
        """free 인 자리 a 에서 시작해 p 의 정수배 뒤(b)도 free 인 가장 긴 구간"""
        best = None
        for a in range(n):
            if not free[a]:
                continue
            for k in range(limit // p, 0, -1):
                b = a + k * p
                if b < n and free[b] and wrap_ok(a, b):
                    if best is None or b - a > best[1] - best[0]:
                        best = (a, b)
                    break
        return best

    same_col = lambda a, b: (bg[a] == bg[b]).all()
    cx = cut(free_x, px, w, MAX_PX, same_col)
    cy = cut(free_y, py, h, MAX_PX, lambda a, b: True)
    # 무늬가 빽빽해 바탕만 지나는 줄이 없으면(격자 무늬) 간격의 정수배로만 자른다
    if cx is None:
        k = max(1, min(MAX_PX, w) // px)
        cx = (0, k * px)
    if cy is None:
        k = max(1, min(MAX_PX, h) // py)
        cy = (0, k * py)
    return img[cy[0]:cy[1], cx[0]:cx[1]], (px, py, stripes)


def main():
    src, dot = sys.argv[1], float(sys.argv[2])
    k = int(sys.argv[3]) if len(sys.argv) > 3 else 12
    name = os.path.splitext(os.path.basename(src))[0]
    a = np.asarray(Image.open(src).convert('RGB'))
    os.makedirs(OUT, exist_ok=True)
    dst = os.path.join(OUT, f'{name}.png')
    if len(np.unique(a[::16, ::16].reshape(-1, 3), axis=0)) == 1:
        Image.new('RGB', (16, 16), tuple(int(v) for v in a[0, 0])).save(dst)
        print(name, '무지', tuple(a[0, 0]))
        return
    img = quantize(sample(a, dot), k)
    tile, (px, py, stripes) = seamless(img)
    Image.fromarray(tile).save(dst)
    print(name, '도트', img.shape[1], 'x', img.shape[0], '→ 타일', tile.shape[1], 'x', tile.shape[0],
          '간격', px, py, '줄무늬' if stripes else '')


if __name__ == '__main__':
    main()
