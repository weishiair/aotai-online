#!/usr/bin/env python3
# =====================================================================
# 鳌太线 · 真实地形构建脚本
#   1. 下载真实 DEM 高程瓦片（AWS Open Data terrain tiles, terrarium 格式, z13）
#   2. 拼接鳌太线区域（107.25-107.95°E, 33.88-34.12°N）高程画布
#   3. 航点吸附到真实山脊/谷地（鳌山、拔仙台自动落在真实峰顶）
#   4. 生成游戏用高度场 terrain.bin + 路线数据 route-data.js
# 运行：python scripts/build-terrain.py
# =====================================================================
import io
import json
import math
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image

Z = 13
LON0, LON1 = 107.25, 107.95
LAT0, LAT1 = 33.88, 34.12          # 南, 北
COLS, ROWS = 512, 256
WORLD_W, WORLD_D = 2400, 1200
ALT_BASE, ALT_SCALE = 2000, 10     # worldY = (海拔-2000)/10
OUT_DIR = "public/shared"

# 航点（经纬度为先验估计，构建时自动吸附到真实地形：peak=峰顶, valley=谷地）
WAYPOINTS = [
    ("塘口",       "start", 107.372, 33.990, "valley", 0.8),
    ("2900营地",   "camp",  107.400, 33.978, "flat",   1.0),
    ("鳌山导航站", "mark",  107.425, 33.962, "peak",   1.2),
    ("鳌山",       "peak",  107.438, 33.960, "peak",   2.0),
    ("飞机梁",     "mark",  107.505, 33.948, "peak",   1.2),
    ("小石河",     "camp",  107.548, 33.952, "flat",   1.2),
    ("药王庙",     "mark",  107.603, 33.950, "peak",   1.5),
    ("西塬",       "camp",  107.650, 33.952, "flat",   1.0),
    ("东塬",       "camp",  107.685, 33.950, "flat",   1.0),
    ("九重石海",   "mark",  107.712, 33.953, "peak",   1.5),
    ("万仙阵",     "mark",  107.738, 33.955, "peak",   1.0),
    ("雷公庙",     "mark",  107.752, 33.956, "peak",   0.5),
    ("拔仙台",     "peak",  107.777, 33.958, "peak",   2.0),
    ("大爷海",     "lake",  107.771, 33.964, "valley", 0.5),
]

# ---------------- 工具 ----------------
def tile_of_lon(lon, z=Z):
    return int((lon + 180) / 360 * 2**z)

def tile_of_lat(lat, z=Z):
    return int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * 2**z)

def fx_of_lon(lon):
    lon = np.asarray(lon, dtype=np.float64)
    return (lon + 180) / 360 * 2**Z * 256

def fy_of_lat(lat):
    lat = np.asarray(lat, dtype=np.float64)
    return (1 - np.arcsinh(np.tan(np.radians(lat))) / np.pi) / 2 * 2**Z * 256

def lon_of_fx(fx):
    return fx / (2**Z * 256) * 360 - 180

def lat_of_fy(fy):
    return math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * fy / (2**Z * 256)))))

def world_to_geo(x, z):
    lon = LON0 + (x / WORLD_W + 0.5) * (LON1 - LON0)
    lat = LAT1 - (z / WORLD_D + 0.5) * (LAT1 - LAT0)
    return lon, lat

def geo_to_world(lon, lat):
    x = (lon - LON0) / (LON1 - LON0) * WORLD_W - WORLD_W / 2
    z = (LAT1 - lat) / (LAT1 - LAT0) * WORLD_D - WORLD_D / 2
    return x, z

def fetch(url, tries=3):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "aotai-prototype/0.4"})
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.read()
        except Exception:
            if i == tries - 1:
                raise
            time.sleep(1.5)

# ---------------- 1. 下载并拼接高程画布 ----------------
x0, x1 = tile_of_lon(LON0), tile_of_lon(LON1)
y0, y1 = tile_of_lat(LAT1), tile_of_lat(LAT0)   # y 随纬度降低而增大（北→南）
NX, NY = x1 - x0 + 1, y1 - y0 + 1
print(f"下载 DEM 瓦片 z{Z} x{x0}-{x1} y{y0}-{y1}（{NX}x{NY} = {NX*NY} 张）…")

canvas = np.zeros((NY * 256, NX * 256), dtype=np.float32)

def load_tile(args):
    import os
    tx, ty = args
    cache = f".terrain-cache/{Z}-{tx}-{ty}.png"
    if os.path.exists(cache):
        with open(cache, "rb") as f:
            data = f.read()
    else:
        data = fetch(f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z}/{tx}/{ty}.png")
        os.makedirs(".terrain-cache", exist_ok=True)
        with open(cache, "wb") as f:
            f.write(data)
    img = np.asarray(Image.open(io.BytesIO(data)).convert("RGB"), dtype=np.float32)
    h = img[:, :, 0] * 256 + img[:, :, 1] + img[:, :, 2] / 256 - 32768
    return tx, ty, h

with ThreadPoolExecutor(8) as pool:
    for tx, ty, h in pool.map(load_tile, [(tx, ty) for ty in range(y0, y1 + 1) for tx in range(x0, x1 + 1)]):
        canvas[(ty - y0) * 256:(ty - y0 + 1) * 256, (tx - x0) * 256:(tx - x0 + 1) * 256] = h

# 清理异常值（偶尔的空洞/尖刺）
bad = (canvas < 500) | (canvas > 5000)
canvas[bad] = np.nan
if np.isnan(canvas).any():
    print(f"修补 {int(np.isnan(canvas).sum())} 个无效像素…")
    for _ in range(4):  # 迭代邻域填充
        filled = np.where(np.isnan(canvas), np.roll(canvas, 1, 0), np.nan)
        canvas = np.where(np.isnan(canvas) & ~np.isnan(filled), filled, canvas)
    canvas = np.nan_to_num(canvas, nan=float(np.nanmean(canvas)))
canvas = np.clip(canvas, 800, 4200)

CX0, CY0 = x0 * 256, y0 * 256  # 画布像素 → 全局瓦片像素原点

def sample_alt(lon, lat):
    """画布双线性采样"""
    fx, fy = fx_of_lon(lon), fy_of_lat(lat)
    fx -= CX0; fy -= CY0
    h, w = canvas.shape
    fx = min(max(fx, 0), w - 1.001); fy = min(max(fy, 0), h - 1.001)
    i0, j0 = int(fx), int(fy)
    tx_, ty_ = fx - i0, fy - j0
    return (canvas[j0, i0] * (1 - tx_) * (1 - ty_) + canvas[j0, i0 + 1] * tx_ * (1 - ty_)
            + canvas[j0 + 1, i0] * (1 - tx_) * ty_ + canvas[j0 + 1, i0 + 1] * tx_ * ty_)

def sample_alt_arr(lon, lat):
    fx = fx_of_lon(lon) - CX0
    fy = fy_of_lat(lat) - CY0
    h, w = canvas.shape
    fx = np.clip(fx, 0, w - 1.001); fy = np.clip(fy, 0, h - 1.001)
    i0 = fx.astype(int); j0 = fy.astype(int)
    tx_, ty_ = fx - i0, fy - j0
    return (canvas[j0, i0] * (1 - tx_) * (1 - ty_) + canvas[j0, i0 + 1] * tx_ * (1 - ty_)
            + canvas[j0 + 1, i0] * (1 - tx_) * ty_ + canvas[j0 + 1, i0 + 1] * tx_ * ty_)

print(f"高程画布 {canvas.shape[1]}x{canvas.shape[0]}：{canvas.min():.0f} ~ {canvas.max():.0f} m")

# ---------------- 2. 生成游戏高度场 ----------------
xs = -WORLD_W / 2 + WORLD_W * np.arange(COLS) / (COLS - 1)
zs = -WORLD_D / 2 + WORLD_D * np.arange(ROWS) / (ROWS - 1)
grid = np.empty((ROWS, COLS), dtype=np.float32)
for j, z in enumerate(zs):
    lon_row = LON0 + (xs / WORLD_W + 0.5) * (LON1 - LON0)
    lat_row = LAT1 - (z / WORLD_D + 0.5) * (LAT1 - LAT0)
    grid[j] = sample_alt_arr(lon_row, np.full(COLS, lat_row))
world_y = (grid - ALT_BASE) / ALT_SCALE
world_y.astype(np.float32).tofile(f"{OUT_DIR}/terrain.bin")
print(f"terrain.bin：{COLS}x{ROWS} Float32 = {COLS*ROWS*4/1024:.0f} KB")

# ---------------- 3. 航点吸附到真实地形 ----------------
wps = []
print("\n航点吸附（先验 → 真实地形）：")
for name, kind, lon, lat, snap, radius_km in WAYPOINTS:
    fx = int(fx_of_lon(lon)) - CX0
    fy = int(fy_of_lat(lat)) - CY0
    dpx = int(radius_km * 1000 / 19.3)  # z13 ≈ 19.3 m/px
    x0p, x1p = max(0, fx - dpx), min(canvas.shape[1] - 1, fx + dpx)
    y0p, y1p = max(0, fy - dpx), min(canvas.shape[0] - 1, fy + dpx)
    win = canvas[y0p:y1p, x0p:x1p]
    if snap == "peak":
        dy, dx = np.unravel_index(win.argmax(), win.shape)
    else:
        dy, dx = np.unravel_index(win.argmin(), win.shape)
    if snap == "flat":
        # 高地平 bench：局部起伏最小且海拔高（营地/扎营平台）
        from numpy.lib.stride_tricks import sliding_window_view
        v = sliding_window_view(win, (5, 5))
        stds = v.std(axis=(2, 3))
        score = stds - (v[:, :, 2, 2] * 0.0015)  # 越平、越高 → 分数越低
        dy, dx = np.unravel_index(score.argmin(), score.shape)
        dy += 2; dx += 2
    sfx, sfy = float(x0p + dx + 0.5 + CX0), float(y0p + dy + 0.5 + CY0)
    slon, slat = float(lon_of_fx(sfx)), float(lat_of_fy(sfy))
    alt = sample_alt(slon, slat)
    wx, wz = geo_to_world(slon, slat)
    wps.append(dict(name=name, kind=kind, lon=slon, lat=slat, alt=round(float(alt)), x=round(wx, 1), z=round(wz, 1)))
    print(f"  {name:6s} ({snap}): ({lon:.3f},{lat:.3f}) → ({slon:.3f},{slat:.3f})  {alt:7.0f} m  世界({wx:.0f},{wz:.0f})")

# 大爷海：在拔仙台附近自动寻找高位湖盆（海拔 3400+ 的局部凹陷 = 冰蚀湖盆）
bxm = next(w for w in wps if w["name"] == "拔仙台")
from numpy.lib.stride_tricks import sliding_window_view
fx = int(fx_of_lon(bxm["lon"])) - CX0
fy = int(fy_of_lat(bxm["lat"])) - CY0
dpx = int(2000 / 19.3)
win = canvas[max(0, fy - dpx):fy + dpx, max(0, fx - dpx):fx + dpx]
v = sliding_window_view(win, (11, 11))
box_mean = v.mean(axis=(2, 3))
center = win[5:-5, 5:-5]
score = box_mean - center
mask = (center >= 3400) & (center <= 3700)
score = np.where(mask, score, -1e9)
dy, dx = np.unravel_index(score.argmax(), score.shape)
if score.max() > 4:
    sfx, sfy = float(max(0, fx - dpx) + dx + 5 + 0.5 + CX0), float(max(0, fy - dpx) + dy + 5 + 0.5 + CY0)
    slon, slat = float(lon_of_fx(sfx)), float(lat_of_fy(sfy))
    lake_alt = float(sample_alt(slon, slat))
    wx, wz = geo_to_world(slon, slat)
    for w in wps:
        if w["name"] == "大爷海":
            w.update(lon=slon, lat=slat, alt=round(lake_alt), x=round(wx, 1), z=round(wz, 1))
    print(f"  大爷海 自动湖盆: → ({slon:.3f},{slat:.3f})  {lake_alt:7.0f} m  世界({wx:.0f},{wz:.0f})  凹陷深度 {score.max():.1f} m")

# ---------------- 4. 路线（Catmull-Rom，真实海拔） ----------------
pts = [dict(x=w["x"], y=(w["alt"] - ALT_BASE) / ALT_SCALE, z=w["z"]) for w in wps]
def cr(p0, p1, p2, p3, t):
    t2, t3 = t * t, t * t * t
    return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
samples = []
n, K = len(pts), 40
for i in range(n - 1):
    p0, p1, p2, p3 = pts[max(0, i - 1)], pts[i], pts[i + 1], pts[min(n - 1, i + 2)]
    for j in range(K):
        t = j / K
        samples.append((cr(p0["x"], p1["x"], p2["x"], p3["x"], t),
                        cr(p0["y"], p1["y"], p2["y"], p3["y"], t),
                        cr(p0["z"], p1["z"], p2["z"], p3["z"], t)))
samples.append((pts[-1]["x"], pts[-1]["y"], pts[-1]["z"]))
# 贴地：路线 y 全部取真实 DEM（而非航点海拔插值）—— 真实爬升/下降
samples = [(sx, (sample_alt(*world_to_geo(sx, sz)) - ALT_BASE) / ALT_SCALE, sz) for sx, _, sz in samples]
# 累计里程 + 贴地修正（路线 y 用真实 DEM，消除插值悬空）
s_list, s = [], 0.0
for i, (sx, sy, sz) in enumerate(samples):
    if i:
        s += math.hypot(sx - samples[i - 1][0], sz - samples[i - 1][2])
    s_list.append(s)
route_len = s_list[-1]
# 真实里程（航点经纬度投影）
route_km = 0.0
for i in range(len(wps) - 1):
    a, b = wps[i], wps[i + 1]
    latm = math.radians((a["lat"] + b["lat"]) / 2)
    route_km += math.hypot((b["lon"] - a["lon"]) * 111320 * math.cos(latm), (b["lat"] - a["lat"]) * 110540)
route_km = route_km / 1000 * 1.15  # 加曲线系数 → 实际徒步里程量级
print(f"\n路线：{len(samples)} 采样点 · 世界长度 {route_len:.0f} · 估算真实里程 {route_km:.1f} km")
route_alts = [s[1] * ALT_SCALE + ALT_BASE for s in samples]
print(f"路线海拔剖面：{min(route_alts):.0f} ~ {max(route_alts):.0f} m · 总爬升量级 {sum(max(0, route_alts[i]-route_alts[i-1]) for i in range(1, len(route_alts))):.0f} m")

# ---------------- 5. 输出 route-data.js ----------------
samples_js = json.dumps([[round(x, 2), round(y, 2), round(z, 2), round(s, 2)] for x, y, z, s in
                         [(p[0], p[1], p[2], s_list[i]) for i, p in enumerate(samples)]], ensure_ascii=False)
wps_js = json.dumps([{k: w[k] for k in ("name", "kind", "alt", "x", "z")} for w in wps], ensure_ascii=False, indent=2)

js = f"""// =====================================================================
// 鳌太线 · 真实地形数据（由 scripts/build-terrain.py 自动生成，请勿手改）
// 数据源：AWS Open Data terrain tiles（真实 DEM 高程，terrarum z13）
// 航点经吸附后落在真实峰顶/谷地；海拔为 DEM 实测值。
// 世界坐标：x -1200..1200 ↔ 经度 {LON0}..{LON1}，z -600..600 ↔ 纬度 {LAT0}..{LAT1}（北为 -z）
// =====================================================================
export const ALT_BASE = {ALT_BASE};
export const ALT_SCALE = {ALT_SCALE};
export const WORLD_W = {WORLD_W};
export const WORLD_D = {WORLD_D};
export const GRID_COLS = {COLS};
export const GRID_ROWS = {ROWS};
export const ROUTE_KM = {round(route_km, 1)}; // 估算真实里程（示意换算用）

export const WAYPOINTS = {wps_js};

// 路线采样：[x, y, z, s(累计世界距离)]
export const ROUTE_SAMPLES = {samples_js};

export const ROUTE_LENGTH = {round(route_len, 1)};

export function routePointByDist(sd) {{
  const S = ROUTE_SAMPLES;
  if (sd <= 0) return {{ x: S[0][0], y: S[0][1], z: S[0][2], s: 0 }};
  if (sd >= ROUTE_LENGTH) {{ const p = S[S.length - 1]; return {{ x: p[0], y: p[1], z: p[2], s: ROUTE_LENGTH }}; }}
  let lo = 0, hi = S.length - 1;
  while (lo < hi) {{ const mid = (lo + hi) >> 1; if (S[mid][3] < sd) lo = mid + 1; else hi = mid; }}
  const a = S[lo - 1] ?? S[0], b = S[lo];
  const t = (sd - a[3]) / Math.max(1e-6, b[3] - a[3]);
  return {{ x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t, z: a[2] + (b[2] - a[2]) * t, s: sd }};
}}

// 最近路线点（全量线性扫描；大爷海在拔仙台西北，路线 x 末段不单调）
export function nearestRoute(x, z) {{
  const S = ROUTE_SAMPLES;
  let best = 0, bestD = Infinity;
  for (let i = 0; i < S.length; i += 2) {{
    const d = (S[i][0] - x) ** 2 + (S[i][2] - z) ** 2;
    if (d < bestD) {{ bestD = d; best = i; }}
  }}
  const p = S[best];
  return {{ x: p[0], y: p[1], z: p[2], s: p[3], dist: Math.sqrt(bestD), index: best }};
}}

export function worldYToAlt(y) {{ return Math.round(y * ALT_SCALE + ALT_BASE); }}
"""
with open(f"{OUT_DIR}/route-data.js", "w", encoding="utf-8") as f:
    f.write(js)
print(f"route-data.js 已生成（{len(js)/1024:.0f} KB）")

# ---------------- 6. 关键海拔 sanity ----------------
alt_of = {w["name"]: w["alt"] for w in wps}
print(f"\n真实海拔核对：鳌山 {alt_of['鳌山']}（实际≈3475） · 拔仙台 {alt_of['拔仙台']}（实际≈3767） · 大爷海 {alt_of['大爷海']}（实际≈3590） · 塘口 {alt_of['塘口']}（实际≈2319）")
if abs(alt_of["拔仙台"] - 3767) > 120 or abs(alt_of["鳌山"] - 3475) > 150:
    print("⚠️ 主要峰海拔偏差较大，请检查 bbox / 航点先验！")
else:
    print("✅ 主要峰海拔与实际吻合，真实地形构建成功")
