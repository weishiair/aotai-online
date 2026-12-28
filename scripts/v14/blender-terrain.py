"""Bake a playable surface over the Copernicus GLO-30 elevation grid.

Uses the released traverse and branches as fixed horizontal controls. Only the
local landforms and footings are reconstructed. The source DEM is read-only.

blender --background --factory-startup --python-exit-code 1 \
    --python scripts/v14/blender-terrain.py -- --ziliao ziliao [--no-surface]
"""

from pathlib import Path
import json
import math
import struct
import sys
import tempfile
import zipfile

import numpy as np

try:
    import bpy
    IN_BLENDER = True
except ImportError:
    IN_BLENDER = False

# ---------------- Constants (must match public/shared/mountain.js) ----------------
LON0, LON1 = 107.25, 107.95
LAT0, LAT1 = 33.88, 34.12
ALT_BASE = 2000.0
ALT_SCALE = 8.0
W = 0.7 * 111320.0 * math.cos(math.radians(34.0)) / ALT_SCALE
D = 0.24 * 110540.0 / ALT_SCALE
COLS, ROWS = 4097, 2049
BASE_DIR = Path("public/shared")
ART_DIR = Path("public/art")


# ---------------- Pure-NumPy Helpers ----------------
def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def gaussian_1d(arr, sigma, axis=-1):
    if sigma <= 0.05:
        return arr.copy()
    radius = max(1, int(math.ceil(3.0 * sigma)))
    k = np.arange(-radius, radius + 1, dtype=np.float64)
    w = np.exp(-0.5 * (k / sigma) ** 2)
    w /= w.sum()
    arr_m = np.moveaxis(arr, axis, -1)
    pad_width = [(0, 0)] * (arr_m.ndim - 1) + [(radius, radius)]
    padded = np.pad(arr_m, pad_width, mode="edge")
    out = np.zeros_like(arr_m, dtype=np.float64)
    n = arr_m.shape[-1]
    for i, weight in enumerate(w):
        out += weight * padded[..., i : i + n]
    return np.moveaxis(out, -1, axis)


def bicubic_sample(grid, rows_f, cols_f):
    """Catmull-Rom bicubic interpolation of a 2D array."""
    h, w = grid.shape
    r = np.clip(rows_f, 0.0, h - 1.000001)
    c = np.clip(cols_f, 0.0, w - 1.000001)
    r0 = np.floor(r).astype(np.int32)
    c0 = np.floor(c).astype(np.int32)
    tr = r - r0
    tc = c - c0

    def catmull(t):
        t2 = t * t
        t3 = t2 * t
        return (
            -0.5 * t + t2 - 0.5 * t3,
            1.0 - 2.5 * t2 + 1.5 * t3,
            0.5 * t + 2.0 * t2 - 1.5 * t3,
            -0.5 * t2 + 0.5 * t3,
        )

    wr = catmull(tr)
    wc = catmull(tc)
    out = np.zeros(r.shape, dtype=np.float64)
    for dr in (-1, 0, 1, 2):
        rr = np.clip(r0 + dr, 0, h - 1)
        row_acc = np.zeros(r.shape, dtype=np.float64)
        for dc in (-1, 0, 1, 2):
            cc = np.clip(c0 + dc, 0, w - 1)
            row_acc += wc[dc + 1] * grid[rr, cc]
        out += wr[dr + 1] * row_acc
    return out


def bilinear_sample(grid, x, z):
    u = np.clip((x / W + 0.5) * (grid.shape[1] - 1), 0.0, grid.shape[1] - 1.000001)
    v = np.clip((z / D + 0.5) * (grid.shape[0] - 1), 0.0, grid.shape[0] - 1.000001)
    i = u.astype(np.int32)
    j = v.astype(np.int32)
    a = u - i
    b = v - j
    return (
        ((1.0 - a) * grid[j, i] + a * grid[j, i + 1]) * (1.0 - b)
        + ((1.0 - a) * grid[j + 1, i] + a * grid[j + 1, i + 1]) * b
    )


def find_ziliao(cli_path=None):
    for c in [
        Path(cli_path) if cli_path else None,
        Path("ziliao"),
        Path("../aotai-online/ziliao"),
        Path("../../aotai-online/ziliao"),
    ]:
        if c and c.is_dir():
            return c.resolve()
    return None


def load_real_dem_4097(ziliao_dir):
    v11_m = np.fromfile(BASE_DIR / "qinling-v11.bin", dtype="<i2").reshape(1025, 2049).astype(np.float64) / 10.0 + ALT_BASE
    print(f"[DEM] Outer Copernicus GLO-30 qinling-v11.bin: {v11_m.shape}, {v11_m.min():.1f}~{v11_m.max():.1f}m")

    rows_q = np.linspace(0.0, v11_m.shape[0] - 1.0, ROWS)
    cols_q = np.linspace(0.0, v11_m.shape[1] - 1.0, COLS)
    rr, cc = np.meshgrid(rows_q, cols_q, indexing="ij")
    dem_m = bicubic_sample(v11_m, rr, cc)

    if not IN_BLENDER:
        raise RuntimeError("Run with Blender to read the native GeoTIFF")
    dem_zip = ziliao_dir / "鳌太线地形数据_较新高程.zip"
    with tempfile.TemporaryDirectory() as tmp:
        with zipfile.ZipFile(dem_zip) as zf:
            tif_rel = "高程/鳌太线_Copernicus_DEM_GLO30.tif"
            zf.extract(tif_rel, tmp)
        tif_path = Path(tmp) / tif_rel
        raw = tif_path.read_bytes()
        endian = "<" if raw[:2] == b"II" else ">"
        ifd_off = struct.unpack_from(endian + "I", raw, 4)[0]
        n_ent = struct.unpack_from(endian + "H", raw, ifd_off)[0]
        scale = (1.0 / 3600.0, 1.0 / 3600.0, 0.0)
        tie = (0.0, 0.0, 0.0, 107.35, 34.075, 0.0)
        for i in range(n_ent):
            off = ifd_off + 2 + i * 12
            tag, typ, cnt, val = struct.unpack_from(endian + "HHII", raw, off)
            if tag == 33550:
                scale = struct.unpack_from(endian + f"{cnt}d", raw, val)
            elif tag == 33922:
                tie = struct.unpack_from(endian + f"{cnt}d", raw, val)

        img = bpy.data.images.load(str(tif_path), check_existing=False)
        img.colorspace_settings.name = "Non-Color"
        tw, th, ch = img.size[0], img.size[1], img.channels
        px = np.empty(tw * th * ch, dtype=np.float32)
        img.pixels.foreach_get(px)
        bpy.data.images.remove(img)
        tif_m = px.reshape(th, tw, ch)[::-1, :, 0].astype(np.float64)

        lon_left, lat_top = tie[3], tie[4]
        dlon, dlat = scale[0], scale[1]
        lon_right = lon_left + (tw - 1) * dlon
        lat_bot = lat_top - (th - 1) * dlat
        print(
            f"[DEM] Native Float32 Copernicus GLO-30 GeoTIFF: {tw}x{th}, "
            f"lon={lon_left:.3f}..{lon_right:.3f}, lat={lat_bot:.3f}..{lat_top:.3f}, "
            f"{tif_m.min():.1f}~{tif_m.max():.1f}m"
        )

        lons = np.linspace(LON0, LON1, COLS)
        lats = np.linspace(LAT1, LAT0, ROWS)
        ri = np.where((lats >= lat_bot) & (lats <= lat_top))[0]
        ci = np.where((lons >= lon_left) & (lons <= lon_right))[0]
        r_f = (lat_top - lats[ri]) / dlat
        c_f = (lons[ci] - lon_left) / dlon
        rr_t, cc_t = np.meshgrid(r_f, c_f, indexing="ij")
        core_m = bicubic_sample(tif_m, rr_t, cc_t)

        ny, nx = core_m.shape
        edge = np.minimum(
            np.minimum(np.arange(ny), ny - 1 - np.arange(ny))[:, None],
            np.minimum(np.arange(nx), nx - 1 - np.arange(nx))[None, :],
        )
        w_core = smooth(0.0, 48.0, edge)
        sub = dem_m[np.ix_(ri, ci)]
        dem_m[np.ix_(ri, ci)] = sub * (1.0 - w_core) + core_m * w_core

    return (dem_m - ALT_BASE) / ALT_SCALE


def traverse():
    """Read the released main line and both fitted offshoots as survey control.

    Recomputing shortest paths over a different surface moves the branches
    even when the main line matches. Keep the map and old saves aligned.
    """
    path = BASE_DIR / "traverse.js"
    contents = path.read_text(encoding="utf-8")

    def rows(name):
        # Generated JS arrays contain JSON rows followed by a trailing comma.
        _, declaration, tail = contents.partition(f"export const {name} = [")
        payload, end, _ = tail.partition("];")
        if not declaration or not end:
            raise ValueError(f"Missing {name} in {path}")
        return json.loads("[" + payload.rstrip().rstrip(",") + "]")

    line = np.asarray(rows("LINE"), dtype=np.float64)
    marks = rows("LANDMARKS") + rows("SCENIC")
    branches = rows("BRANCHES")
    if line.ndim != 2 or line.shape[1] != 2 or len(line) < 2:
        raise ValueError("Invalid main trail coordinates")
    chainage = np.r_[0.0, np.cumsum(np.linalg.norm(np.diff(line, axis=0), axis=1))]
    if np.any(np.diff(chainage) <= 0) or not np.isfinite(chainage).all():
        raise ValueError("Invalid main trail distances")
    ids = {m["id"] for m in marks}
    if ids != SECTIONS.keys() or len(marks) != len(ids):
        raise ValueError(f"Landmark mismatch between traverse and relief: {ids ^ SECTIONS.keys()}")
    if any(not 0 <= m["sample"] < len(line) for m in marks):
        raise ValueError("Invalid landmark location")
    branch_ids = {b["id"] for b in branches}
    if branch_ids != {"wind", "slope"} or len(branches) != len(branch_ids):
        raise ValueError(f"Missing, duplicate or unknown branches in {path}")
    controls = {m["id"]: line[m["sample"]] for m in marks}
    for branch in branches:
        points = np.asarray(branch["points"], dtype=np.float64)
        if (points.ndim != 2 or points.shape[1] != 3 or len(points) < 2
                or not np.isfinite(points).all() or np.any(np.diff(points[:, 2]) <= 0)):
            raise ValueError(f"Invalid branch coordinates: {branch['id']}")
        endpoints = [controls[branch["start"]], controls[branch["end"]]]
        if (not np.allclose(points[[0, -1], :2], endpoints, rtol=0, atol=.001)
                or points[0, 2] != 0 or points[-1, 2] != 1):
            raise ValueError(f"Disconnected branch: {branch['id']}")
    return line, chainage, sorted(marks, key=lambda p: p["sample"]), branches


# Half-length, half-width (scene units), relief of rock buttresses and depth of
# the gullies (game metres). The crest itself comes from the highest ground in
# each survey section. A path traversing a slope need not be on the crest.
SECTIONS = {
    "village": (83, 73, 1, 3), "shed": (88, 70, 3, 7), "fire": (69, 90, 1, 3),
    "camp2900": (88, 78, 2, 5), "bonsai": (95, 72, 5, 10), "baiqi": (72, 75, 4, 8),
    "beacon": (120, 111, 5, 9), "ao": (110, 140, 4, 6), "meadow": (160, 135, 4, 10),
    "shrine": (110, 115, 5, 9), "wheat": (142, 130, 14, 19), "buckwheat": (110, 150, 8, 14),
    "hollow": (88, 96, 5, 11), "plane": (124, 145, 12, 21), "rib1": (139, 110, 15, 20),
    "rib2": (154, 168, 18, 25), "rib3": (138, 136, 12, 17), "saddle": (92, 121, 4, 8),
    "south": (147, 117, 5, 12), "pyramid": (129, 122, 11, 17), "notch": (113, 125, 13, 19),
    "tower2": (119, 149, 17, 24), "spring3": (96, 129, 9, 17), "west": (150, 130, 5, 12),
    "scree": (154, 162, 9, 15), "east": (116, 108, 3, 7), "array": (95, 127, 5, 8),
    "thunder": (118, 137, 5, 11), "taibai": (123, 145, 4, 7), "plateau": (162, 170, 3, 9),
    "upper": (104, 121, 7, 13), "lake": (77, 98, 8, 10), "summit": (109, 134, 11, 19),
    "highGate": (112, 130, 9, 14), "divide": (124, 161, 8, 19), "shelter": (100, 101, 4, 12),
    "mingxing": (91, 93, 10, 14), "forest": (82, 100, 5, 11), "rest": (103, 96, 4, 8),
    "brook": (67, 97, 4, 11), "fields": (83, 113, 2, 5), "exit": (82, 105, 2, 4),
}


class Relief:
    def __init__(self, dem, line, distance, marks, branches):
        self.source = dem
        self.ground = dem.copy()
        self.line = line
        self.distance = distance
        self.index = {p["id"]: p["sample"] for p in marks}
        self.x = np.linspace(-W / 2, W / 2, COLS)
        self.z = np.linspace(-D / 2, D / 2, ROWS)
        # Protect the actual segments, including switchbacks and branch heads.
        clearance = np.full(dem.shape, 12.0, dtype=np.float32)
        for path in [line, *(np.asarray(b["points"])[:, :2] for b in branches)]:
            for a, b in zip(path, path[1:]):
                d = b - a
                window, x, z = self.patch((a + b) / 2, 12 + np.linalg.norm(d))
                ox, oz = x + .5 * d[0], z + .5 * d[1]
                t = np.clip((ox * d[0] + oz * d[1]) / max(1e-8, d @ d), 0, 1)
                dist = np.hypot(ox - t * d[0], oz - t * d[1])
                np.minimum(clearance[window], dist, out=clearance[window])
        self.free = smooth(2.65, 8.5, clearance)

    def patch(self, center, radius):
        cx, cz = center
        i, j = np.searchsorted(self.x, [cx - radius, cx + radius])
        k, l = np.searchsorted(self.z, [cz - radius, cz + radius])
        return np.s_[k:l, i:j], self.x[None, i:j] - cx, self.z[k:l, None] - cz

    def station(self, s):
        return np.array([np.interp(s, self.distance, a) for a in self.line.T])

    def axes(self, name, radius):
        s = self.distance[self.index[name]]
        vec = self.station(s + radius) - self.station(s - radius)
        return vec / np.linalg.norm(vec)

    def carve_sections(self):
        for name, i in self.index.items():
            length, width, relief, depth = SECTIONS[name]
            center = self.line[i]
            patch, x, z = self.patch(center, math.hypot(length, width) + 18)
            dx, dz = self.axes(name, .48 * length)
            along = x * dx + z * dz
            across = x * dz - z * dx
            # Survey normal to the divide. A smooth crest spline keeps chutes
            # continuous around corners rather than radiating from a waypoint.
            sections = np.arange(-length, length + 5, 5.0)
            offsets = np.arange(-26, 27, 2.0)
            heights = bilinear_sample(self.source,
                center[0] + sections[:, None] * dx + offsets * dz,
                center[1] + sections[:, None] * dz - offsets * dx)
            ridge = gaussian_1d(offsets[heights.argmax(axis=1)], 2.6)
            side = across - np.interp(along, sections, ridge)
            dist = np.abs(side)
            fade = (1 - smooth(.44, 1, np.hypot(along / length, across / width))) * self.free[patch]
            # Fractures bifurcate downhill. Stagger the major and minor joints
            # on opposite slopes, and retain unbroken sod on broad crowns.
            phase = (center[0] + center[1]) * .17
            warp = 4.5 * np.sin(.075 * side + phase) + 3.5 * np.sin(.054 * along + .017 * side)
            course = along + warp + .13 * side + .006 * along * side
            cracks = np.abs(np.sin(.103 * course + phase) + .37 * np.sin(.22 * along - .056 * side))
            slots = (1 - smooth(.02, .52, cracks)) * smooth(4, 35, dist)
            ribs = (1 - smooth(.09, .71, np.abs(np.cos(.24 * course - .026 * side))))
            flank = smooth(1, 17, dist) * (1 - smooth(45, width, dist))
            crown = np.maximum(0, 1 - dist / 9) ** 1.5
            strong = smooth(.05, .8, np.ptp(heights, axis=1) / 26)
            weight = .33 + .67 * np.interp(along, sections, strong)
            increment = relief * (crown + flank * (ribs - .37)) - depth * slots
            # Narrow, scalloped rock edges on the blade crossings. The
            # opposing shoulders carry the continuous grassy traverse.
            exposed = {"wheat": -1, "rib1": -1, "rib2": 1, "rib3": 1, "tower2": -1}
            if name in exposed:
                brow = side * exposed[name] - 4.7 + 1.5*np.cos(.16*along + phase)
                teeth = np.maximum(0, 1 - np.abs(brow)/6.3)
                fissures = np.abs(np.sin(.41*along + .12*side + .38*warp))
                increment += relief * (teeth * (.44 + 1.24*fissures) - .95*slots*smooth(4, 9, brow))
            if name == "hollow":
                # The floor is grass. A raised, fan-shaped deposit banked
                # against the far side is visible behind the tents at 06:36.
                tongue = np.maximum(0, 1 - np.abs(across + 7 + .16*along)/24)
                increment += 13 * tongue * smooth(11, 31, along)*(1-smooth(40, 66, along))
            if name == "scree":
                tongue = np.cos(.34*along + .105*across + .62*np.sin(.18*across))
                # Convex fronts of three successive deposits, separated by
                # flatter shelves on the climb (06b/c, video 03 at 04:15).
                fronts = -2.2 + .37*side + 1.09*np.sin(.125*side)
                sheets = np.zeros_like(along)
                for level, slope, size in [(-38, .51, 15), (-23, .28, 18), (-7, .21, 13)]:
                    run = along - level - slope*fronts
                    sheets += size*np.maximum(0, 1 - np.abs(run-1)/8.7)**1.5
                increment += (sheets+6.6*tongue+4.2*ribs)*(1-smooth(19,64,dist))
            self.ground[patch] += fade * weight * increment / ALT_SCALE

    def plane_shoulder(self):
        # 06a and the up-valley view past 飞机梁. A short shoulder runs
        # across the first long descent, then breaks into a steeper rib.
        # The eastern edge dips under the grassy approach to Liang I.
        a, b = (self.distance[self.index[k]] for k in ('plane', 'rib1'))
        center = self.station((a+b)*.5)
        patch, x, z = self.patch(center, 36)
        d = np.hypot(x/14.8, z/16.4)
        self.ground[patch] += .215 * z * (1 - smooth(.28, 1, d))

    def benches(self):
        # Small clearings, each tilted with its actual slope. The field and
        # temple steps are cut on the shared, finer grid in height.js.
        for name, u, v, width, length, grade in [
            ("village", 0, 13, 7.5, 21, .12), ("shed", -1.6, 0, 5, 6, .07),
            ("camp2900", -2, 1, 7, 8, .05), ("hollow", -1, 2, 10, 12, -.02),
            ("saddle", 1, 0, 10, 13, -.08), ("west", -1, -2, 6, 9, -.01),
            ("east", 1, 0, 12, 10, .012), ("highGate", -1, 0, 8, 7, -.08),
            ("forest", 0, 0, 4.35, 6.4, -.116), ("rest", 1.2, -1, 6, 6, -.12), ("exit", 0, -2, 9, 10, -.032),
        ]:
            i = self.index[name]
            cx, cz = self.line[i]
            s = self.distance[i]
            fx, fz = self.station(s + 7) - self.station(s - 2)
            yaw = np.arctan2(fx, fz)
            patch, x, z = self.patch((cx, cz), 60)
            cross = math.cos(yaw) * x - math.sin(yaw) * z
            along = math.sin(yaw) * x + math.cos(yaw) * z
            edge = np.hypot((cross - u) / width, (along - v) / length)
            floor = bilinear_sample(self.source, self.line[i:i+1, 0], self.line[i:i+1, 1])[0]
            weight = 1 - smooth(.72, 1.95, edge)
            self.ground[patch] += (floor + grade * along - self.ground[patch]) * weight

    def pyramid(self):
        # 37 / 03:37–03:49. Intersect inclined planes at a short granite arête.
        # Its long shoulder falls away from the broken face towards the turf.
        p, x, z = self.patch((-41, 1110), 32)
        u, v = .796 * x - .605 * z, .605 * x + .796 * z
        h = self.ground[p]
        lip = np.maximum(1.66 * u - .15 * v, -.83 * u + .21 * v)
        back = np.maximum(-1.15 * v + .32 * u, .94 * v - .23 * u)
        spine = 188.85 - np.maximum(lip, back) - .22 * np.abs(.81 * u + .3 * v)
        shoulder = 184.55 - .84 * np.abs(u + 4.8 + .3 * v) - .85 * np.abs(v - 1.6)
        flank = 181.6 - .68 * np.abs(u + 8.4) - .64 * np.abs(v + 1.4)
        cap = np.maximum(np.maximum(spine, shoulder), flank)
        joints = .52 * np.abs(np.sin(u * 1.27 + v * .37)) + .25 * np.sin(1.51 * v)
        h += np.maximum(0, cap - joints - h) * self.free[p] * (1 - smooth(15, 25, np.hypot(x, z)))

    def cirque(self):
        # 47 / 12:25. The game lake occupies the head of an open trough. Give
        # the two side walls different lengths, dips and erosion patterns. The
        # low sill leads into a ravine, the south side meets the summit route.
        p, x, z = self.patch((1847, 559), 128)
        h = self.ground[p]
        y = (3590 - ALT_BASE) / ALT_SCALE
        r = np.hypot(x, z)
        cross = x + .21 * z + 3 * np.sin(z * .09)
        side = np.abs(cross)
        gap = smooth(9, 35, side)
        north = -z - .18 * x
        fall = np.maximum(0, north - 21 - .097 * side)
        lip = y + 1.09 - .82*fall - .063*np.maximum(0, r-31)
        ribs = np.sin(.51 * cross + .38 * z) + .67 * np.sin(.84 * z - .33 * x)
        left = np.minimum(9.6 + ribs, .59 * (-x - 24) + .11 * z)
        # A dipping ramp above the blue roof and one steep, jointed face.
        # Its skyline runs back into the rest of the divide, with an open
        # slot between the projecting spur and the opposite moraine.
        spine = x - 48.1 + .29*z - 2.3*np.sin(z*.21)
        cracks = np.abs(np.sin(.34*z + .18*x + .53*np.cos(.35*x)))
        head = 20.3 - .44*np.abs(z-4.6) - .34*np.abs(spine)
        shoulder = 14.7 - .18*np.abs(z+6.1) - .15*np.abs(spine-5.9)
        scarp = np.maximum(head, shoulder) + .41*ribs + .65*cracks
        scarp = np.maximum(scarp, 9.7 - .24*np.abs(spine) + .52*ribs)
        buttress = smooth(-8, 3, z) * (1 - smooth(10, 20, z))
        front = (1.09 + .92*buttress)*(x-31) + .18*z + 1.41*cracks
        right = np.minimum(scarp, front)
        # Down-valley both lateral rock shoulders gradually merge with GLO-30.
        wall = np.maximum(left, right) - (.38 - .22 * gap) * np.maximum(0, north - 13)
        ledge = np.maximum(lip, y + wall + .36 * ribs * gap)
        blend = (1 - smooth(49, 91, r)) * (1 - smooth(11, 32, z))
        base = y - 1.25 + 2.02 * smooth(15, 27, r)
        target = base + (np.maximum(h, ledge) - base) * smooth(22, 38, r)
        # The outlet faces the low side of the real valley. Fit this short
        # arc of the moraine to the traced northern shoreline and let cuts
        # in the terminal ridge drain into the underlying ravine. A circular
        # pad here leaves a conspicuous straight wall when seen from below.
        outside = -z - 19 + .0122 * (x - 6)**2
        flutes = x - .13*z + 1.27*np.sin(.17*z + .29*x)
        rills = np.abs(np.sin(.26*flutes + .43*np.cos(.45*x+.15*z)))
        spurs = np.sin(.34*x + .054*z) + .41*np.sin(.74*flutes)
        tongue = 1.5 + .82*spurs + .23*ribs
        slope = np.maximum(0, outside - .86)
        crest = .71 + .37*spurs + .39*ribs
        till = y + crest - .74*slope + smooth(3, 14, outside) * (
            1.31*tongue - 1.26 * (1 - smooth(.06, .66, rills)) - 2.1)
        outlet = smooth(-1, 3.6, outside) * (1 - smooth(10, 27, np.abs(cross)))
        outlet *= smooth(8, 21, -z)
        target += (np.maximum(h, till) - target) * outlet
        h += (target - h) * blend * self.free[p]

    def summit(self):
        # A stepped bedrock platform in a narrow promontory (22, 23, 25).
        # Side faces break into separate buttresses below the dry stone walls.
        cx, cz = self.line[self.index["summit"]]
        p, x, z = self.patch((cx, cz + 10.8), 45)
        h = self.ground[p]
        c, s = math.cos(-2.65), math.sin(-2.65)
        u, v = c * x - s * z, s * x + c * z
        level = (3767 - ALT_BASE) / ALT_SCALE - 2.32 * smooth(-9, .8, v)
        steps = np.sin(.68 * v) + .54 * np.cos(1.72 * v + .18 * u)
        outside = np.maximum(np.maximum(-u - 5.55, u - 5.25), -v - 19.25 + .39 * np.abs(u + 2.7))
        fall = np.maximum(0, outside - .65 * steps * smooth(.4, 4, outside))
        split = np.abs(np.sin(1.74*u - .36*v) + .32*np.sin(.93*v))
        depth = np.minimum(fall * (2.56 + .38 * steps), 9.7 + .49 * fall)
        depth = depth * (1 - .56 * smooth(4, 10, u))
        lip = (1 - smooth(5, 18, fall)) * smooth(.3, 4, fall)
        nose = level - depth + 2.65 * lip * (split-.49)
        weight = (1 - smooth(0, 10, v)) * (1 - smooth(19, 37, np.hypot(x, z)))
        h += (nose - h) * weight * self.free[p]

    def gorge(self):
        # Tributary crosses under the playable bridge. Height at either bank
        # approaches the deck, with a shallower gravel shelf on the inner bend.
        i = self.index["brook"]
        s = self.distance[i]
        forward = self.station(s + 7) - self.station(s - 2)
        fx, fz = forward / np.linalg.norm(forward)
        p, x, z = self.patch(self.line[i], 48)
        h = self.ground[p]
        u, v = fz * x - fx * z, fx * x + fz * z
        course = v - .038 * u - .85 * np.sin(.25 * u)
        stream = (1954 - ALT_BASE) / ALT_SCALE - 2.18 - .093 * u
        bank = smooth(2.4, 8.8, np.abs(course))
        shelf = stream + bank * (2.12 + .093 * u) - .43 * np.sign(v) * np.maximum(0, np.abs(v) - 9.6)
        blend = (1 - smooth(10, 24, np.abs(u))) * (1 - smooth(11, 34, np.abs(v)))
        h += (shelf - h) * blend


def reconstruct(base, line, distance, marks, branches):
    land = Relief(base, line, distance, marks, branches)
    land.carve_sections()
    land.plane_shoulder()
    land.benches()
    land.pyramid()
    land.cirque()
    land.summit()
    land.gorge()
    return land.ground


def satellite_cover(ziliao_dir, dem_y):
    """Fuse Sentinel-2 L2A with local height and slope at atlas resolution."""
    blend_zip = ziliao_dir / "鳌太线三维地形模型.zip"
    sw, sh = 1025, 513
    s_lon0, s_lon1, s_lat0, s_lat1 = 107.35, 107.81, 33.885, 34.075
    with tempfile.TemporaryDirectory() as tmp:
        with zipfile.ZipFile(blend_zip) as zf:
            blend_rel = "鳌太线三维地形模型/鳌太线三维地形模型.blend"
            zf.extract(blend_rel, tmp)
        with bpy.data.libraries.load(str(Path(tmp) / blend_rel), link=False) as (df, dt):
            dt.images = [n for n in df.images if "Sentinel2" in n]
        if not dt.images:
            raise ValueError(f"Missing Sentinel-2 imagery in {blend_zip}")
        img = dt.images[0]
        iw, ih, ch = img.size[0], img.size[1], img.channels
        px = np.empty(iw * ih * ch, dtype=np.float32)
        img.pixels.foreach_get(px)
        bpy.data.images.remove(img)
        rgb = px.reshape(ih, iw, ch)[::-1, :, :3]

    L_lon, L_lat = np.meshgrid(np.linspace(LON0, LON1, sw), np.linspace(LAT1, LAT0, sh))
    u = np.clip((L_lon - s_lon0) / (s_lon1 - s_lon0) * (iw - 1), 1.0, iw - 2.001)
    v = np.clip((s_lat1 - L_lat) / (s_lat1 - s_lat0) * (ih - 1), 1.0, ih - 2.001)
    inside = (L_lon >= s_lon0) & (L_lon <= s_lon1) & (L_lat >= s_lat0) & (L_lat <= s_lat1)
    cov = smooth(0.0, 0.018, np.minimum(np.minimum(L_lon - s_lon0, s_lon1 - L_lon), np.minimum(L_lat - s_lat0, s_lat1 - L_lat)))
    ui, vi = u.astype(np.int32), v.astype(np.int32)
    samp = sum(rgb[vi + dr, ui + dc, :] for dr in (-1, 0, 1) for dc in (-1, 0, 1)) / 9.0
    r, g, b = samp[:, :, 0], samp[:, :, 1], samp[:, :, 2]
    lum = 0.299 * r + 0.587 * g + 0.114 * b
    max_c, min_c = np.maximum(np.maximum(r, g), b), np.minimum(np.minimum(r, g), b)
    sat = (max_c - min_c) / np.maximum(1e-4, max_c)
    exg = g - 0.5 * (r + b)

    # Distinguish shaded rock faces above the treeline from wooded valleys.
    step_r = (dem_y.shape[0] - 1) // (sh - 1)
    step_c = (dem_y.shape[1] - 1) // (sw - 1)
    d_sub = dem_y[::step_r, ::step_c]
    alt_m = d_sub * ALT_SCALE + ALT_BASE
    gy_s, gx_s = np.gradient(d_sub, D / (sh - 1), W / (sw - 1))
    sl_s = np.hypot(gx_s, gy_s)

    below_treeline = 1.0 - smooth(3020.0, 3340.0, alt_m)
    high_alpine = smooth(3220.0, 3540.0, alt_m)
    steep_rock = smooth(0.42, 0.78, sl_s)

    # Bare granite / scree: bright neutral Sentinel-2 rock OR steep high-altitude talus/scree
    opt_rock = smooth(0.22, 0.48, lum) * (1.0 - smooth(0.015, 0.075, exg)) * (1.0 - smooth(0.28, 0.55, sat))
    rock = np.clip(np.maximum(opt_rock, high_alpine * (0.45 + 0.55 * steep_rock) * (1.0 - smooth(0.03, 0.09, exg))), 0.0, 1.0)
    # Forest: strictly below treeline, driven by dark-green Sentinel-2 canopy & subalpine valley prior
    opt_forest = smooth(-0.02, 0.05, exg) * (1.0 - smooth(0.18, 0.40, lum))
    valley_forest = (1.0 - smooth(2450.0, 2980.0, alt_m)) * (1.0 - steep_rock * 0.65)
    forest = np.clip(below_treeline * np.maximum(opt_forest, valley_forest * 0.85) * (1.0 - rock * 0.85), 0.0, 1.0)
    # Alpine meadow: green/olive turf between treeline and alpine scree
    meadow = np.clip((1.0 - rock) * (1.0 - forest) * np.maximum(smooth(0.08, 0.25, lum), smooth(-0.01, 0.04, exg)), 0.0, 1.0)

    out = np.zeros((sh, sw, 4), dtype=np.uint8)
    out[:, :, 0] = np.clip(np.rint(rock * 255.0), 0, 255).astype(np.uint8)
    out[:, :, 1] = np.clip(np.rint(forest * 255.0), 0, 255).astype(np.uint8)
    out[:, :, 2] = np.clip(np.rint(meadow * 255.0), 0, 255).astype(np.uint8)
    out[:, :, 3] = np.clip(np.rint(cov * 255.0), 0, 255).astype(np.uint8)
    out[~inside, 3] = 0
    return out


def write_grid(path, array):
    # Do not expose a truncated elevation field to a concurrently loading game.
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
        staged = Path(tmp) / path.name
        array.tofile(staged)
        staged.replace(path)
    print(f"[Output] {path} {array.shape} {array.dtype}, {path.stat().st_size} bytes")


def main():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    ziliao_arg = None
    save_blend = None
    do_surface = True
    i = 0
    while i < len(argv):
        if argv[i] == "--ziliao" and i + 1 < len(argv):
            ziliao_arg = argv[i + 1]; i += 2
        elif argv[i] == "--save-blend" and i + 1 < len(argv):
            save_blend = argv[i + 1]; i += 2
        elif argv[i] == "--no-surface":
            do_surface = False; i += 1
        else:
            i += 1

    ziliao_dir = find_ziliao(ziliao_arg)
    if not ziliao_dir:
        raise FileNotFoundError("Provide the Copernicus and Sentinel-2 archives with --ziliao")
    print(f"[Qinling relief] ziliao={ziliao_dir}, grid={COLS}x{ROWS}")

    P, S, marks, branches = traverse()
    print(f"[Route] Read {len(P)} points, {len(marks)} landmarks, {len(branches)} branches")
    base_dem = load_real_dem_4097(ziliao_dir)
    data = reconstruct(base_dem, P, S, marks, branches)

    # Write pass-v14.bin (4097x2049 Int16 decimetre)
    scaled = np.rint(data * (ALT_SCALE * 10.0))
    if not np.all(np.isfinite(scaled) & (np.abs(scaled) < 32767)):
        raise ValueError("Elevation outside Int16 decimetre range")
    surface = satellite_cover(ziliao_dir, data) if do_surface else None
    write_grid(BASE_DIR / "pass-v14.bin", scaled.astype("<i2"))
    if surface is not None:
        write_grid(ART_DIR / "surface-cover.bin", surface)

    # Report the actual shipped grid including decimetre rounding.
    diff_m = scaled / 10 - base_dem * ALT_SCALE
    print(
        f"[DEM audit] Delta vs raw Copernicus GLO-30 across entire 64.6x26.5km range: "
        f"mean_abs={np.abs(diff_m).mean():.3f}m, |diff|>5m={(np.abs(diff_m)>5).mean()*100:.4f}%, "
        f"|diff|>20m={(np.abs(diff_m)>20).mean()*100:.4f}%, min={diff_m.min():.1f}m, max={diff_m.max():.1f}m"
    )
    alt = ALT_BASE + ALT_SCALE * bilinear_sample(data, P[:, 0], P[:, 1])
    glo = ALT_BASE + ALT_SCALE * bilinear_sample(base_dem, P[:, 0], P[:, 1])
    print("      km   ground   glo30   diff   landmark")
    for m in marks:
        ii = m["sample"]
        print(f"{0.008 * S[ii]:8.2f}  {alt[ii]:6.0f}  {glo[ii]:6.0f}  {alt[ii]-glo[ii]:+5.1f}   {m['name']}")
    print(f"distance={0.008 * S[-1]:.2f}km  gain={sum(np.maximum(0.0, np.diff(alt))):.0f}m  descent={sum(np.maximum(0.0, -np.diff(alt))):.0f}m")

    if save_blend and IN_BLENDER:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        step = 4
        sub_y = data[::step, ::step]
        sh, sw = sub_y.shape
        XX, ZZ = np.meshgrid(np.linspace(-W / 2.0, W / 2.0, sw), np.linspace(-D / 2.0, D / 2.0, sh))
        verts = np.column_stack([XX.ravel(), -ZZ.ravel(), sub_y.ravel()]).astype(np.float32)
        ig = np.arange(sh * sw, dtype=np.int32).reshape(sh, sw)
        # The 1025 × 513 preview maps game +Z to Blender -Y. Wind faces toward the sky.
        faces = np.column_stack([
            ig[:-1, :-1].ravel(), ig[1:, :-1].ravel(),
            ig[1:, 1:].ravel(), ig[:-1, 1:].ravel(),
        ])
        mesh = bpy.data.meshes.new(f"Qinling_{sw}x{sh}")
        mesh.vertices.add(len(verts))
        mesh.vertices.foreach_set("co", verts.ravel())
        mesh.loops.add(len(faces) * 4)
        mesh.loops.foreach_set("vertex_index", faces.ravel())
        mesh.polygons.add(len(faces))
        mesh.polygons.foreach_set("loop_start", np.arange(0, len(faces) * 4, 4, dtype=np.int32))
        mesh.polygons.foreach_set("loop_total", np.full(len(faces), 4, dtype=np.int32))
        mesh.update()
        obj = bpy.data.objects.new("Qinling_Terrain", mesh)
        bpy.context.scene.collection.objects.link(obj)
        Path(save_blend).parent.mkdir(parents=True, exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=str(Path(save_blend).resolve()))
        print(f"[Blender] Saved terrain scene: {save_blend}")


if __name__ == "__main__":
    main()
