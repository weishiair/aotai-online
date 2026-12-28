#!/usr/bin/env python3
"""
鳌太线 · 归途 (v1.5 帐内 3D 交互空间)
Blender 5.3.1 自动化建模、PBR 贴图生成、多角度预览渲染与 GLB 导出脚本。
"""
import argparse
import math
import os
import sys
import tempfile
import numpy as np
import bpy
import bmesh
from mathutils import Vector, Matrix


def parse_args():
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1:]
    else:
        argv = []
    p = argparse.ArgumentParser()
    p.add_argument("--preview-dir", default="", help="渲染预览图输出目录")
    p.add_argument("--blend-out", default="", help="保存 .blend 源文件路径")
    p.add_argument("--glb-out", default="", help="导出 .glb 路径")
    p.add_argument("--samples", type=int, default=64, help="EEVEE 渲染采样数")
    p.add_argument("--res-x", type=int, default=1280)
    p.add_argument("--res-y", type=int, default=720)
    return p.parse_args(argv)


# ─────────────────────────────────────────────────────────────
# 1. 程序化 PBR 贴图（落盘临时 PNG 再加载 + pack，100% 兼容 Blender 5.3 & glTF）
# ─────────────────────────────────────────────────────────────
_TMP_DIR = tempfile.mkdtemp(prefix="aotai_tent_tex_")


def _pack_rgba_image(name, rgba_float, colorspace="sRGB"):
    h, w, _ = rgba_float.shape
    raw = bpy.data.images.new(name=f"_raw_{name}", width=w, height=h, alpha=True, float_buffer=False)
    raw.pixels.foreach_set(np.clip(rgba_float, 0.0, 1.0).astype(np.float32).ravel())
    raw.update()
    png_path = os.path.join(_TMP_DIR, f"{name}.png")
    raw.filepath_raw = png_path
    raw.file_format = "PNG"
    raw.save()
    bpy.data.images.remove(raw)

    img = bpy.data.images.load(png_path, check_existing=False)
    img.name = name
    img.colorspace_settings.name = colorspace
    img.pack()
    return img


def _height_to_normal(height, strength=2.0):
    dh_dx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 0.5 * strength
    dh_dy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 0.5 * strength
    nx = -dh_dx
    ny = -dh_dy
    nz = np.ones_like(height)
    inv = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    out = np.empty((*height.shape, 4), dtype=np.float32)
    out[..., 0] = nx * inv * 0.5 + 0.5
    out[..., 1] = ny * inv * 0.5 + 0.5
    out[..., 2] = nz * inv * 0.5 + 0.5
    out[..., 3] = 1.0
    return out


def _fbm_tileable(size, seed=1, octaves=4):
    rng = np.random.default_rng(seed)
    acc = np.zeros((size, size), dtype=np.float32)
    amp = 0.5
    for o in range(octaves):
        freq = 2 ** (o + 2)
        g = rng.random((freq, freq)).astype(np.float32)
        ys = np.linspace(0, freq, size, endpoint=False)
        xs = np.linspace(0, freq, size, endpoint=False)
        y0 = np.floor(ys).astype(int) % freq
        x0 = np.floor(xs).astype(int) % freq
        y1 = (y0 + 1) % freq
        x1 = (x0 + 1) % freq
        fy = ys - np.floor(ys)
        fx = xs - np.floor(xs)
        fy = fy * fy * (3 - 2 * fy)
        fx = fx * fx * (3 - 2 * fx)
        v00 = g[y0[:, None], x0[None, :]]
        v10 = g[y0[:, None], x1[None, :]]
        v01 = g[y1[:, None], x0[None, :]]
        v11 = g[y1[:, None], x1[None, :]]
        interp = (v00 * (1 - fx[None, :]) + v10 * fx[None, :]) * (1 - fy[:, None]) + \
                 (v01 * (1 - fx[None, :]) + v11 * fx[None, :]) * fy[:, None]
        acc += interp * amp
        amp *= 0.5
    return (acc - acc.min()) / (acc.max() - acc.min() + 1e-6)


def generate_textures():
    tex = {}
    S = 512
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)

    # 1. 防撕裂格纹尼龙 Ripstop（高山暖橙 / 普通冷蓝 / 背包深橄榄 / 潮湿深蓝冲锋衣）
    weave = 0.22 * np.sin(xx * math.pi * 0.5) * np.sin(yy * math.pi * 0.5)
    grid_x = np.exp(-((xx % 16.0) - 1.5) ** 2 / 0.85)
    grid_y = np.exp(-((yy % 16.0) - 1.5) ** 2 / 0.85)
    rip = np.clip(grid_x + grid_y, 0.0, 1.0)
    wrinkle = _fbm_tileable(S, seed=11, octaves=4)
    seam = np.exp(-((xx - S * 0.5) ** 2) / 14.0)
    rip_h = weave * 0.14 + rip * 0.36 + wrinkle * 0.52 - seam * 0.35
    tex["ripstop_nrm"] = _pack_rgba_image("Tex_Ripstop_Nrm", _height_to_normal(rip_h, 2.2), "Non-Color")

    rough_rip = np.clip(0.56 + 0.16 * wrinkle - 0.10 * rip - 0.15 * seam, 0.28, 0.88)
    tex["ripstop_rough"] = _pack_rgba_image(
        "Tex_Ripstop_Rough",
        np.stack([rough_rip, rough_rip, rough_rip, np.ones_like(rough_rip)], axis=-1),
        "Non-Color",
    )

    for key, base_rgb in [
        ("alpine_col", (0.90, 0.41, 0.13)),   # 经典高山探险暖橙
        ("normal_col", (0.24, 0.52, 0.62)),   # 普通三季帐冷灰蓝
        ("pack_col",   (0.26, 0.33, 0.27)),   # 探险橄榄灰 55L 登山包
        ("wet_col",    (0.14, 0.28, 0.38)),   # 潮湿深海蓝冲锋衣
        ("repair_col", (0.58, 0.48, 0.33)),   # 蜡染卡其帆布工具卷
    ]:
        col = np.zeros((S, S, 4), dtype=np.float32)
        shade = 0.86 + 0.18 * wrinkle + 0.07 * rip - 0.18 * seam
        for c in range(3):
            col[..., c] = np.clip(base_rgb[c] * shade, 0.0, 1.0)
        col[..., 3] = 1.0
        tex[key] = _pack_rgba_image(f"Tex_{key}", col, "sRGB")

    # 2. 防水盆底牛津布（深炭灰带防滑斜纹）
    floor_n = _fbm_tileable(S, seed=23, octaves=4)
    twill = 0.5 + 0.5 * np.sin((xx + yy) * 0.45)
    floor_h = 0.14 * twill + 0.48 * floor_n
    tex["floor_nrm"] = _pack_rgba_image("Tex_Floor_Nrm", _height_to_normal(floor_h, 1.8), "Non-Color")
    fcol = np.zeros((S, S, 4), dtype=np.float32)
    fshade = 0.84 + 0.22 * floor_n + 0.06 * twill
    for c, v in enumerate((0.16, 0.18, 0.21)):
        fcol[..., c] = np.clip(v * fshade, 0.0, 1.0)
    fcol[..., 3] = 1.0
    tex["floor_col"] = _pack_rgba_image("Tex_Floor_Col", fcol, "sRGB")

    # 3. 经典蛋巢铝膜防潮垫（Z-Lite 六角凹凸）
    py, px = np.mgrid[0:S, 0:S].astype(np.float32)
    cell = 20.0
    gx = px / cell
    gy = py / (cell * 0.866)
    shift = (np.floor(gy) % 2) * 0.5
    fx = (gx + shift) % 1.0 - 0.5
    fy = (gy % 1.0) - 0.5
    dist = np.sqrt(fx * fx + fy * fy)
    dimple = np.clip(1.0 - (dist / 0.43) ** 2, 0.0, 1.0)
    alt = ((np.floor(gx + shift) + np.floor(gy)) % 2) * 2.0 - 1.0
    pad_h = 0.5 + 0.44 * dimple * alt
    tex["pad_nrm"] = _pack_rgba_image("Tex_Pad_Nrm", _height_to_normal(pad_h, 4.5), "Non-Color")
    pcol = np.zeros((S, S, 4), dtype=np.float32)
    pshade = 0.72 + 0.28 * pad_h
    for c, v in enumerate((0.62, 0.64, 0.66)):
        pcol[..., c] = np.clip(v * pshade, 0.0, 1.0)
    pcol[..., 3] = 1.0
    tex["pad_col"] = _pack_rgba_image("Tex_Pad_Col", pcol, "sRGB")

    # 4. 羽绒/化纤睡袋饱满立衬格纹
    by, bx = np.mgrid[0:S, 0:S].astype(np.float32)
    phase = (by / S) * 11.0 * math.pi
    pillow = np.abs(np.sin(phase)) ** 0.52
    stitch = np.exp(-((np.abs(np.sin(phase))) ** 2) / 0.009)
    bnoise = _fbm_tileable(S, seed=37, octaves=4)
    bag_h = pillow * 0.88 + bnoise * 0.18 - stitch * 0.32
    tex["bag_nrm"] = _pack_rgba_image("Tex_Bag_Nrm", _height_to_normal(bag_h, 4.5), "Non-Color")
    for key, rgb in [
        ("bag_down_col", (0.78, 0.22, 0.14)),   # 经典高山暗红橙羽绒睡袋
        ("bag_norm_col", (0.24, 0.38, 0.50)),   # 普通冷蓝化纤睡袋
        ("bag_mate_col", (0.22, 0.48, 0.36)),   # 队友松林绿羽绒睡袋
    ]:
        bc = np.zeros((S, S, 4), dtype=np.float32)
        bshade = 0.76 + 0.24 * pillow + 0.09 * bnoise - 0.28 * stitch
        for c in range(3):
            bc[..., c] = np.clip(rgb[c] * bshade, 0.0, 1.0)
        bc[..., 3] = 1.0
        tex[key] = _pack_rgba_image(f"Tex_{key}", bc, "sRGB")

    # 5. 秦岭鳌太等高线纸质地图（1024×1024，高清晰度折痕+红虚线穿越主线+营地标点）
    ms = 1024
    my, mx = np.mgrid[0:ms, 0:ms].astype(np.float32)
    nx = (mx / ms - 0.5) * 2.0
    ny = (my / ms - 0.5) * 2.0
    paper_n = _fbm_tileable(ms, seed=55, octaves=3)
    elev = (
        0.95 * np.exp(-((nx + 0.38) ** 2 * 3.5 + (ny - 0.18) ** 2 * 4.5))
        + 1.15 * np.exp(-((nx - 0.42) ** 2 * 3.2 + (ny + 0.12) ** 2 * 3.8))
        + 0.55 * np.exp(-((nx - 0.02) ** 2 * 2.5 + (ny - 0.05) ** 2 * 6.0))
        + 0.16 * paper_n
    )
    c_minor = np.abs(np.sin(elev * 26.0 * math.pi)) < 0.09
    c_major = np.abs(np.sin(elev * 5.2 * math.pi)) < 0.06
    grid = ((mx % 128) < 2) | ((my % 128) < 2)
    route_y = ms * (0.5 + 0.18 * np.sin((mx / ms) * math.pi * 1.45 - 0.4) - 0.12 * (mx / ms - 0.5))
    on_route = (np.abs(my - route_y) < 5.5) & ((mx % 24) < 15) & (mx > 75) & (mx < ms - 75)
    camps = np.zeros((ms, ms), dtype=bool)
    for cx_f in (0.16, 0.34, 0.53, 0.72, 0.86):
        cx = cx_f * ms
        cy = ms * (0.5 + 0.18 * np.sin(cx_f * math.pi * 1.45 - 0.4) - 0.12 * (cx_f - 0.5))
        d2 = (mx - cx) ** 2 + (my - cy) ** 2
        camps |= (d2 < 170) & (d2 > 45)
    border = (mx < 28) | (mx > ms - 28) | (my < 28) | (my > ms - 28)
    inner_frame = ((mx >= 36) & (mx <= 42)) | ((mx >= ms - 42) & (mx <= ms - 36)) | \
                  ((my >= 36) & (my <= 42)) | ((my >= ms - 42) & (my <= ms - 36))
    crease = np.exp(-((mx - ms * 0.5) ** 2) / 36.0) + np.exp(-((my - ms * 0.5) ** 2) / 36.0)

    mcol = np.zeros((ms, ms, 4), dtype=np.float32)
    valley = np.clip(1.0 - elev * 0.9, 0.0, 1.0)
    mcol[..., 0] = 0.91 - 0.09 * valley - 0.04 * paper_n
    mcol[..., 1] = 0.87 - 0.02 * valley - 0.04 * paper_n
    mcol[..., 2] = 0.75 - 0.08 * valley - 0.03 * paper_n
    mcol[grid, :3] *= 0.88
    mcol[c_minor, :3] = (0.58, 0.44, 0.29)
    mcol[c_major, :3] = (0.40, 0.27, 0.16)
    mcol[on_route, :3] = (0.85, 0.14, 0.10)
    mcol[camps, :3] = (0.85, 0.14, 0.10)
    mcol[border, :3] = (0.93, 0.90, 0.82)
    mcol[inner_frame, :3] = (0.24, 0.22, 0.20)
    mcol[..., :3] *= (1.0 - 0.16 * np.clip(crease, 0.0, 1.0))[..., None]
    mcol[..., 3] = 1.0
    tex["map_col"] = _pack_rgba_image("Tex_TopoMap_Col", mcol, "sRGB")
    tex["map_nrm"] = _pack_rgba_image("Tex_TopoMap_Nrm", _height_to_normal(0.16 * paper_n - 0.72 * crease, 2.8), "Non-Color")

    # 6. 高山扁气罐标签（琥珀金 + 炭黑中腰 + 山峰标识）
    cw, ch = 512, 256
    cy, cx = np.mgrid[0:ch, 0:cw].astype(np.float32)
    fcan = np.zeros((ch, cw, 4), dtype=np.float32)
    fcan[..., 0], fcan[..., 1], fcan[..., 2] = 0.90, 0.62, 0.16
    band = (cy > ch * 0.26) & (cy < ch * 0.74)
    fcan[band, :3] = (0.14, 0.16, 0.19)
    stripe = ((cy >= ch * 0.74) & (cy < ch * 0.80)) | ((cy > ch * 0.20) & (cy <= ch * 0.26))
    fcan[stripe, :3] = (0.88, 0.22, 0.11)
    peak1 = (cy > ch * 0.36) & (cy < ch * 0.66 - np.abs(cx - cw * 0.5) * 0.75)
    peak2 = (cy > ch * 0.36) & (cy < ch * 0.58 - np.abs(cx - cw * 0.38) * 0.85)
    peak3 = (cy > ch * 0.36) & (cy < ch * 0.56 - np.abs(cx - cw * 0.62) * 0.85)
    fcan[peak1 | peak2 | peak3, :3] = (0.94, 0.92, 0.86)
    fcan[..., 3] = 1.0
    tex["fuel_col"] = _pack_rgba_image("Tex_FuelCan_Col", fcan, "sRGB")

    # 7. 红白十字急救包
    ky, kx = np.mgrid[0:S, 0:S].astype(np.float32)
    knoise = _fbm_tileable(S, seed=71, octaves=3)
    kcol = np.zeros((S, S, 4), dtype=np.float32)
    for c, v in enumerate((0.80, 0.13, 0.12)):
        kcol[..., c] = np.clip(v * (0.90 + 0.15 * knoise), 0.0, 1.0)
    cross_h = (np.abs(kx - S * 0.5) < S * 0.22) & (np.abs(ky - S * 0.5) < S * 0.072)
    cross_v = (np.abs(kx - S * 0.5) < S * 0.072) & (np.abs(ky - S * 0.5) < S * 0.22)
    kcol[cross_h | cross_v, :3] = (0.96, 0.96, 0.95)
    kcol[..., 3] = 1.0
    tex["medkit_col"] = _pack_rgba_image("Tex_Medkit_Col", kcol, "sRGB")

    # 8. 拉丝钛锅（底部烧蓝紫热氧化）
    ts = 256
    ty, tx = np.mgrid[0:ts, 0:ts].astype(np.float32)
    rng = np.random.default_rng(88)
    streaks = np.repeat(rng.random((ts, 1)).astype(np.float32), ts, axis=1)
    streaks = 0.55 * streaks + 0.45 * _fbm_tileable(ts, seed=89, octaves=3)
    heat = np.clip(1.0 - (ty / ts) * 2.5, 0.0, 1.0)
    tcol = np.zeros((ts, ts, 4), dtype=np.float32)
    tcol[..., 0] = np.clip(0.76 * (1 - heat) + 0.42 * heat + 0.07 * streaks, 0.0, 1.0)
    tcol[..., 1] = np.clip(0.75 * (1 - heat) + 0.45 * heat + 0.07 * streaks, 0.0, 1.0)
    tcol[..., 2] = np.clip(0.72 * (1 - heat) + 0.66 * heat + 0.07 * streaks, 0.0, 1.0)
    tcol[..., 3] = 1.0
    tex["titanium_col"] = _pack_rgba_image("Tex_Titanium_Col", tcol, "sRGB")
    trough = np.clip(0.24 + 0.22 * streaks, 0.14, 0.50)
    tex["titanium_rough"] = _pack_rgba_image(
        "Tex_Titanium_Rough",
        np.stack([trough, trough, trough, np.ones_like(trough)], axis=-1),
        "Non-Color",
    )

    # 9. 内壁网格收纳袋贴图（暗灰网孔 + 顶缘弹力包边）
    my2, mx2 = np.mgrid[0:256, 0:256].astype(np.float32)
    net = ((mx2 % 8) < 2.2) | ((my2 % 8) < 2.2)
    top_hem = my2 > 234
    mnet = np.zeros((256, 256, 4), dtype=np.float32)
    mnet[..., :3] = (0.09, 0.10, 0.12)
    mnet[..., 3] = np.where(top_hem, 0.95, np.where(net, 0.72, 0.18))
    tex["mesh_pocket"] = _pack_rgba_image("Tex_MeshPocket", mnet, "sRGB")

    # 10. 帐壁破损裂口贴图（深黑撕裂锯齿 + 交叉银灰修补胶带）
    ry, rx = np.mgrid[0:256, 0:256].astype(np.float32)
    u = (rx / 256.0 - 0.5) * 2.0
    v = (ry / 256.0 - 0.5) * 2.0
    diag = np.abs(v - 0.55 * u - 0.08 * np.sin(u * 14.0))
    rip_cut = (diag < 0.065) & (np.abs(u) < 0.72)
    tape1 = (np.abs(u + 0.28) < 0.13) & (np.abs(v + 0.15) < 0.42)
    tape2 = (np.abs(u - 0.22) < 0.13) & (np.abs(v - 0.12) < 0.40)
    tcol2 = np.zeros((256, 256, 4), dtype=np.float32)
    tcol2[..., :3] = (0.72, 0.74, 0.77)
    tcol2[rip_cut, :3] = (0.04, 0.06, 0.10)
    tcol2[tape1 | tape2, :3] = (0.68, 0.71, 0.74)
    tcol2[..., 3] = np.where(rip_cut | tape1 | tape2, 0.96, 0.0)
    tex["tear_col"] = _pack_rgba_image("Tex_TearPatch", tcol2, "sRGB")

    # 11. 压缩食品铝箔口粮袋贴图（牛皮纸色+暖橙热封口条+能量标）
    fy2, fx2 = np.mgrid[0:256, 0:256].astype(np.float32)
    fnoise = _fbm_tileable(256, seed=94, octaves=3)
    fcol2 = np.zeros((256, 256, 4), dtype=np.float32)
    fcol2[..., 0] = np.clip(0.76 + 0.08 * fnoise, 0.0, 1.0)
    fcol2[..., 1] = np.clip(0.58 + 0.07 * fnoise, 0.0, 1.0)
    fcol2[..., 2] = np.clip(0.36 + 0.05 * fnoise, 0.0, 1.0)
    band_f = (fy2 > 148) & (fy2 < 214)
    fcol2[band_f, :3] = (0.84, 0.30, 0.11)
    seal = (fy2 > 230) | (fy2 < 20)
    fcol2[seal, :3] = (0.58, 0.56, 0.52)
    fcol2[..., 3] = 1.0
    tex["food_col"] = _pack_rgba_image("Tex_FoodPouch_Col", fcol2, "sRGB")

    return tex


# ─────────────────────────────────────────────────────────────
# 2. PBR 材质构造器
# ─────────────────────────────────────────────────────────────
def make_pbr_mat(
    name,
    base_color=(0.7, 0.7, 0.7, 1.0),
    metallic=0.0,
    roughness=0.65,
    color_tex=None,
    normal_tex=None,
    normal_strength=1.0,
    rough_tex=None,
    uv_scale=(1.0, 1.0),
    emission=None,
    emission_strength=0.0,
    alpha=1.0,
    use_tex_alpha=False,
    double_sided=False,
):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    mat.use_backface_culling = not double_sided
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (420, 0)
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (100, 0)
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    bsdf.inputs["Base Color"].default_value = base_color
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Alpha"].default_value = alpha
    if emission is not None and emission_strength > 0:
        bsdf.inputs["Emission Color"].default_value = (*emission[:3], 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength

    mapping = None
    if color_tex or normal_tex or rough_tex:
        tc = nt.nodes.new("ShaderNodeTexCoord")
        tc.location = (-680, 0)
        mapping = nt.nodes.new("ShaderNodeMapping")
        mapping.location = (-480, 0)
        mapping.inputs["Scale"].default_value = (uv_scale[0], uv_scale[1], 1.0)
        nt.links.new(tc.outputs["UV"], mapping.inputs["Vector"])

    if color_tex:
        n = nt.nodes.new("ShaderNodeTexImage")
        n.image = color_tex
        n.location = (-240, 220)
        nt.links.new(mapping.outputs["Vector"], n.inputs["Vector"])
        nt.links.new(n.outputs["Color"], bsdf.inputs["Base Color"])
        if use_tex_alpha:
            nt.links.new(n.outputs["Alpha"], bsdf.inputs["Alpha"])

    if rough_tex:
        n = nt.nodes.new("ShaderNodeTexImage")
        n.image = rough_tex
        n.location = (-240, -20)
        nt.links.new(mapping.outputs["Vector"], n.inputs["Vector"])
        nt.links.new(n.outputs["Color"], bsdf.inputs["Roughness"])

    if normal_tex:
        n = nt.nodes.new("ShaderNodeTexImage")
        n.image = normal_tex
        n.location = (-260, -280)
        nt.links.new(mapping.outputs["Vector"], n.inputs["Vector"])
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nmap.location = (-20, -260)
        nmap.inputs["Strength"].default_value = normal_strength
        nt.links.new(n.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def link_obj(obj, col):
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    col.objects.link(obj)
    return obj


def set_smooth(obj):
    if obj.type == "MESH" and obj.data:
        obj.data.polygons.foreach_set("use_smooth", [True] * len(obj.data.polygons))


def ensure_box_uv(mesh, scale=1.0):
    bm = bmesh.new()
    bm.from_mesh(mesh)
    uv_layer = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for l in f.loops:
            co = l.vert.co
            if az >= ax and az >= ay:
                u, v = co.x * scale, co.y * scale
            elif ax >= ay and ax >= az:
                u, v = co.y * scale, co.z * scale
            else:
                u, v = co.x * scale, co.z * scale
            l[uv_layer].uv = (u, v)
    bm.to_mesh(mesh)
    bm.free()


def make_mesh_obj(name, bm, col, mat=None, smooth=True, auto_uv_scale=None):
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    if auto_uv_scale is not None:
        ensure_box_uv(mesh, auto_uv_scale)
    obj = bpy.data.objects.new(name, mesh)
    link_obj(obj, col)
    if mat is not None:
        obj.data.materials.append(mat)
    if smooth:
        set_smooth(obj)
    return obj


# ─────────────────────────────────────────────────────────────
# 3. 帐篷穹顶曲面（平滑圆拱门洞，无锯齿）
# ─────────────────────────────────────────────────────────────
def tent_dome_surface(u, v, height=1.26, half_w=.92, half_l=1.18):
    # 从地布一侧跨过帐顶到另一侧，纵向沿帐长。门框和拱杆共用采样面。
    a = math.pi * u
    y = 2*v - 1
    x = -half_w*math.cos(a)*(1-.052*y*y)
    z = height * math.sin(a)**.86 * (1-.205*y*y)
    tension = math.sin(math.pi*(u-v))*math.sin(math.pi*(u+v))
    z *= 1 - .052*abs(tension) + .006*math.sin(33*u+18*v)*tension
    return Vector((x,half_l*y*(1-.15*math.sin(a)**2),z))


def door_edge(u):
    a = math.pi*u
    return Vector((-.50*math.cos(a),1.085-.145*math.sin(a),.054+.750*math.sin(a)))


def build_tent_shell(name, col, wall_mat, floor_mat, pole_mat, pocket_mat, is_alpine=True):
    root = bpy.data.objects.new(name, None)
    link_obj(root, col)
    half_w = .92 if is_alpine else .85
    half_l = 1.18 if is_alpine else 1.12
    height = 1.26 if is_alpine else 1.14
    bm = bmesh.new()
    uv = bm.loops.layers.uv.verify()
    nu, nv = 48, 32
    def strip(fn, count, backwards=False):
        previous = None
        for j in range(count+1):
            row = [bm.verts.new(fn(i/nu,j/count)) for i in range(nu+1)]
            if previous:
                for i in range(nu):
                    quad = (previous[i],row[i],row[i+1],previous[i+1])
                    face = bm.faces.new(quad[::-1] if backwards else quad)
                    for lp in face.loops:
                        p = lp.vert.co
                        lp[uv].uv = ((p.x+p.z*.28)*2.4,(p.y-p.z*.85)*2.4)
            previous = row
    def surface(u,v):
        return tent_dome_surface(u,v,height,half_w,half_l)
    strip(surface,nv)
    strip(lambda u,t: surface(u,1).lerp(door_edge(u),t),6)
    strip(lambda u,t: surface(u,0).lerp(Vector((surface(u,0).x,-half_l,.001)),t),8,True)
    bmesh.ops.remove_doubles(bm,verts=list(bm.verts),dist=.0001)
    shell_obj = make_mesh_obj(f"{name}_Canopy",bm,col,wall_mat,smooth=True)
    shell_obj.parent = root

    # B. 防水盆底地布
    bm_f = bmesh.new()
    nx_f, ny_f = 22, 26
    fv = [[None] * (ny_f + 1) for _ in range(nx_f + 1)]
    for i in range(nx_f + 1):
        u = (i / nx_f) * 2.0 - 1.0
        for j in range(ny_f + 1):
            v = (j / ny_f) * 2.0 - 1.0
            x = u * (half_w - 0.01)
            y = v * (half_l - 0.01)
            edge = max(abs(u), abs(v))
            lip = 0.08 * max(0.0, (edge - 0.89) / 0.11) ** 1.4
            if v > 0.89 and abs(u) < 0.56:
                lip *= 0.4
            z = 0.004 + lip + 0.0025 * math.sin(x * 8.0) * math.cos(y * 7.0)
            fv[i][j] = bm_f.verts.new((x, y, z))
    uv_f = bm_f.loops.layers.uv.verify()
    for i in range(nx_f):
        for j in range(ny_f):
            f = bm_f.faces.new((fv[i][j], fv[i + 1][j], fv[i + 1][j + 1], fv[i][j + 1]))
            for lp in f.loops:
                lp[uv_f].uv = (lp.vert.co.x * 1.5, lp.vert.co.y * 1.5)
    floor_obj = make_mesh_obj(f"{name}_Floor", bm_f, col, floor_mat, smooth=True)
    floor_obj.parent = root

    # C. 交叉碳纤/铝合金拱杆（均匀贴于内帐内侧 2.4cm，完整顺滑不穿进穿出）
    def add_pole_arch(pname, mode, radius=0.011, npts=36, inset=0.024):
        bm_p = bmesh.new()
        pts = []
        for k in range(npts + 1):
            t = k / npts
            if mode == "diagA":
                u, v = t, t
            elif mode == "diagB":
                u, v = t, 1.0 - t
            else:
                u, v = t, 0.52
            pts.append(tent_dome_surface(u, v, height=height - inset, half_w=half_w - inset, half_l=half_l - inset))
        rings = []
        segs = 8
        for k, p in enumerate(pts):
            tan = (pts[min(npts, k + 1)] - pts[max(0, k - 1)]).normalized()
            up = Vector((0, 1, 0)) if k == 0 else b2
            b1 = up.cross(tan).normalized()
            b2 = tan.cross(b1).normalized()
            rings.append([bm_p.verts.new(p + (b1 * math.cos(s / segs * math.tau) + b2 * math.sin(s / segs * math.tau)) * radius) for s in range(segs)])
        for k in range(npts):
            for s in range(segs):
                s1 = (s + 1) % segs
                bm_p.faces.new((rings[k][s], rings[k][s1], rings[k + 1][s1], rings[k + 1][s]))
        pobj = make_mesh_obj(pname, bm_p, col, pole_mat, smooth=True, auto_uv_scale=2.0)
        pobj.parent = root

    add_pole_arch(f"{name}_Pole_A", "diagA", radius=0.012 if is_alpine else 0.009)
    add_pole_arch(f"{name}_Pole_B", "diagB", radius=0.012 if is_alpine else 0.009)
    if is_alpine:
        add_pole_arch(f"{name}_Pole_Ridge", "ridge", radius=0.010)

    # 由内帐门框向前撑出整片弧形前厅，后沿始终在门帘外侧。
    bm_v = bmesh.new()
    previous = None
    for j in range(13):
        t = j/12
        row = []
        for i in range(33):
            a = math.pi*i/32
            start = door_edge(i/32)
            start.y += .032
            end = Vector((-.49*math.cos(a),half_l+.80-.19*math.sin(a),.73*math.sin(a)))
            p = start.lerp(end,t)
            p.x *= 1+.18*math.sin(t*math.pi)
            p.z += .022*math.sin(t*math.pi)*math.sin(a)*math.cos(4*a)
            row.append(bm_v.verts.new(p))
        if previous:
            for i in range(32):
                bm_v.faces.new((previous[i],row[i],row[i+1],previous[i+1]))
        previous = row
    vest_obj = make_mesh_obj(f"{name}_VestibuleFly", bm_v, col, wall_mat, smooth=True, auto_uv_scale=4.2)
    vest_obj.parent = root

    # E. 门厅雪地底面（严格从内帐门坎外侧开始，绝不穿入黑色盆底地布）
    bm_g = bmesh.new()
    g0 = bm_g.verts.new((-0.72, half_l * 0.97, -0.008))
    g1 = bm_g.verts.new((0.72, half_l * 0.97, -0.008))
    g2 = bm_g.verts.new((0.52, half_l + 0.88, -0.008))
    g3 = bm_g.verts.new((-0.52, half_l + 0.88, -0.008))
    bm_g.faces.new((g0, g1, g2, g3))
    bmesh.ops.subdivide_edges(bm_g, edges=bm_g.edges[:], cuts=5, use_grid_fill=True)
    for vt in bm_g.verts:
        vt.co.z += 0.008 * math.sin(vt.co.x * 8.0) * math.cos(vt.co.y * 9.0)
    snow_mat = make_pbr_mat(f"{name}_VestibuleSnow", (0.76, 0.82, 0.90, 1.0), roughness=0.84)
    gobj = make_mesh_obj(f"{name}_VestibuleGround", bm_g, col, snow_mat, smooth=True, auto_uv_scale=1.5)
    gobj.parent = root

    # F. 贴合曲面的半透明暗灰网兜（左右顶缘均朝上，紧贴内壁绝不浮空）
    for side, sname in [(-1, "L"), (1, "R")]:
        bm_pk = bmesh.new()
        pu_min, pu_max = (0.045, 0.115) if side < 0 else (0.885, 0.955)
        pv_min, pv_max = 0.40, 0.58
        nu_p, nv_p = 5, 8
        g_pk = [[None] * (nv_p + 1) for _ in range(nu_p + 1)]
        for i in range(nu_p + 1):
            # frac_h: 0=底部, 1=顶部弹力袋口
            frac_h = i / nu_p
            u = (pu_min + (pu_max - pu_min) * frac_h) if side < 0 else (pu_max - (pu_max - pu_min) * frac_h)
            for j in range(nv_p + 1):
                v = pv_min + (pv_max - pv_min) * (j / nv_p)
                p = tent_dome_surface(u, v, height=height - 0.02, half_w=half_w - 0.025, half_l=half_l - 0.02)
                bulge = 0.024 * math.sin((j / nv_p) * math.pi) * frac_h
                p.x -= side * bulge
                g_pk[i][j] = bm_pk.verts.new(p)
        uv_p = bm_pk.loops.layers.uv.verify()
        for i in range(nu_p):
            for j in range(nv_p):
                vs = (g_pk[i][j], g_pk[i][j + 1], g_pk[i + 1][j + 1], g_pk[i + 1][j])
                f = bm_pk.faces.new(vs if side < 0 else vs[::-1])
                uv_quad = [(j / nv_p, i / nu_p), ((j + 1) / nv_p, i / nu_p), ((j + 1) / nv_p, (i + 1) / nu_p), (j / nv_p, (i + 1) / nu_p)]
                for lp, uv in zip(f.loops, uv_quad if side < 0 else uv_quad[::-1]):
                    lp[uv_p].uv = uv
        pk_obj = make_mesh_obj(f"{name}_MeshPocket_{sname}", bm_pk, col, pocket_mat, smooth=True)
        pk_obj.parent = root

    # G. 门洞顺滑黑色包边拉链轨（紧贴精确门洞椭圆线）
    bm_trim = bmesh.new()
    segs_a = 32
    ring_prev = None
    for k in range(segs_a + 1):
        ang = k / segs_a * math.pi
        p = door_edge(k/segs_a)
        p.y -= .035
        radial = Vector((-math.cos(ang),0,math.sin(ang)))
        ring = [bm_trim.verts.new(p + (radial*math.cos(s/6*math.tau) +
                Vector((0,math.sin(s/6*math.tau),0)))*.014) for s in range(6)]
        if ring_prev:
            for s in range(6):
                s1 = (s + 1) % 6
                bm_trim.faces.new((ring_prev[s], ring[s], ring[s1], ring_prev[s1]))
        ring_prev = ring
    trim_obj = make_mesh_obj(f"{name}_DoorZipTrim", bm_trim, col, pole_mat, smooth=True, auto_uv_scale=4.0)
    trim_obj.parent = root

    return root


# ─────────────────────────────────────────────────────────────
# 4. 交互物件建模
# ─────────────────────────────────────────────────────────────
def build_door_curtains(col, wall_mat, metal_mat, orange_cord_mat, y_door=1.06):
    root = bpy.data.objects.new("Interact_Zipper", None)
    link_obj(root, col)

    # 门轴逐行固定在拱形包边上。形态键将内缘从收拢的褶子展开至门中线。
    for side, sname in [(-1, "Left"), (1, "Right")]:
        bm = bmesh.new()
        uv = bm.loops.layers.uv.verify()
        nu, nv = 20, 32
        closed = []
        prev = None
        for j in range(nv+1):
            v = j/nv
            edge = door_edge(.5 + side*.5*v)
            row = []
            for i in range(nu+1):
                u = i/nu
                pleat = math.sin(6*math.pi*u + .6*math.sin(v*7))
                bunch = .20 - .12*math.exp(-((v-.62)/.17)**2)
                fy = edge.y-.024-u*.020
                row.append(bm.verts.new((edge.x*(1-bunch*u),fy+.016*pleat,edge.z)))
                closed.append((edge.x*(1-u)-side*.004*u,fy+.006*pleat+.018*math.sin(math.pi*u),edge.z))
            if prev:
                for i in range(nu):
                    quad = (prev[i],prev[i+1],row[i+1],row[i])
                    face = bm.faces.new(quad if side>0 else quad[::-1])
                    for loop in face.loops:
                        loop[uv].uv = (loop.vert.co.x*5,loop.vert.co.z*2)
            prev = row
        curtain = make_mesh_obj(f"DoorCurtain_{sname}",bm,col,wall_mat,smooth=True)
        curtain.parent = root
        curtain.shape_key_add(name="Basis")
        close = curtain.shape_key_add(name="Closed")
        for vert,co in zip(close.data,closed):
            vert.co = co

    # 右侧醒目拉链金属头 + 橘色拉绳环
    bm_z = bmesh.new()
    bmesh.ops.create_cube(bm_z, size=1.0, matrix=Matrix.Translation((0.354, y_door - 0.158, 0.50)) @ Matrix.Diagonal((0.022, 0.012, 0.038, 1)))
    zip_pull = make_mesh_obj("Zipper_Pull", bm_z, col, metal_mat, smooth=False)
    zip_pull.parent = root

    bm_zc = bmesh.new()
    bmesh.ops.create_cone(bm_zc, cap_ends=True, segments=8, radius1=0.005, radius2=0.005, depth=0.055,
                          matrix=Matrix.Translation((0.354, y_door - 0.158, 0.455)))
    zip_cord = make_mesh_obj("Zipper_Cord", bm_zc, col, orange_cord_mat, smooth=True)
    zip_cord.parent = root

    # 门外出口点击区（渲染隐藏，仅 GLB 射线检测用）
    bm_ex = bmesh.new()
    bmesh.ops.create_grid(bm_ex, x_segments=1, y_segments=1, size=0.34,
                          matrix=Matrix.Translation((0.0, y_door + 0.65, 0.46)) @ Matrix.Rotation(math.pi * 0.5, 4, "X"))
    inv_mat = make_pbr_mat("Mat_InvisibleHit", (1, 1, 1, 0), alpha=0.0, double_sided=True)
    ex_obj = make_mesh_obj("Interact_DoorExit", bm_ex, col, inv_mat, smooth=False)
    ex_obj.hide_render = True
    return root, ex_obj


def build_sleeping_pad(name, col, x_center, y_center, pad_mat):
    bm = bmesh.new()
    w, l, h = 0.52, 1.56, 0.024
    nx, ny = 10, 26
    top_v = [[None] * (ny + 1) for _ in range(nx + 1)]
    bot_v = [[None] * (ny + 1) for _ in range(nx + 1)]
    for i in range(nx + 1):
        u = i / nx - 0.5
        for j in range(ny + 1):
            v = j / ny - 0.5
            x = x_center + u * w
            y = y_center + v * l
            fold = 0.005 * (1.0 - abs(math.sin((v + 0.5) * 6.0 * math.pi)) ** 0.35)
            round_edge = 1.0 - 0.35 * max(0.0, (abs(u) * 2.0 - 0.88) / 0.12) ** 2
            top_v[i][j] = bm.verts.new((x, y, 0.012 + (h - fold) * round_edge))
            bot_v[i][j] = bm.verts.new((x, y, 0.010))
    uv_l = bm.loops.layers.uv.verify()
    for i in range(nx):
        for j in range(ny):
            f = bm.faces.new((top_v[i][j], top_v[i + 1][j], top_v[i + 1][j + 1], top_v[i][j + 1]))
            for lp in f.loops:
                lp[uv_l].uv = ((lp.vert.co.x - x_center) * 2.6, (lp.vert.co.y - y_center) * 2.6)
    for i in range(nx):
        bm.faces.new((bot_v[i][0], bot_v[i + 1][0], top_v[i + 1][0], top_v[i][0]))
        bm.faces.new((top_v[i][ny], top_v[i + 1][ny], bot_v[i + 1][ny], bot_v[i][ny]))
    for j in range(ny):
        bm.faces.new((top_v[0][j], top_v[0][j + 1], bot_v[0][j + 1], bot_v[0][j]))
        bm.faces.new((bot_v[nx][j], bot_v[nx][j + 1], top_v[nx][j + 1], top_v[nx][j]))
    return make_mesh_obj(name, bm, col, pad_mat, smooth=True)


def build_sleeping_bag(name, col, x_center, y_center, bag_mat, liner_mat, puffy=1.0, yaw=0.0):
    root = bpy.data.objects.new(name, None)
    root.location = (x_center, y_center, 0.036)
    root.rotation_euler = (0, 0, yaw)
    link_obj(root, col)

    bm = bmesh.new()
    n_len, n_rad, length = 77, 36, 1.44
    rings = []
    for j in range(n_len + 1):
        t = j / n_len
        y = (t - 0.5) * length
        if t < 0.14:
            u = t / 0.14
            rx = 0.18 + 0.09 * math.sin(u * math.pi * 0.5)
            rz = (0.075 + 0.065 * math.sin(u * math.pi * 0.5)) * puffy
        elif t > 0.88:
            u = (1.0 - t) / 0.12
            rx = 0.07 + 0.12 * (u ** 0.55)
            rz = (0.05 + 0.09 * (u ** 0.55)) * puffy
        else:
            u = (t - 0.14) / 0.74
            rx = 0.27 - 0.09 * (u ** 1.15)
            rz = (0.132 - 0.018 * u + 0.022 * math.sin(u * math.pi)) * puffy
        baffle = .91 + (.22 if puffy >= 1.0 else .11) * abs(math.sin(t*11*math.pi))**.6
        rz *= baffle
        rx *= (0.98 + 0.03 * baffle)
        ring = []
        for i in range(n_rad):
            a = (i / n_rad) * math.tau
            px = math.cos(a) * rx
            pz = math.sin(a) * rz
            pz -= .017*math.exp(-((px-.13)/.012)**2)*max(0,math.sin(a))
            pz += .003*math.sin(14*a+41*t)
            if pz < 0:
                pz *= 0.22
            pz += rz * 0.26
            if t < 0.20 and math.sin(a) > 0.25:
                pz -= 0.065 * (1.0 - t / 0.20) * (math.sin(a) - 0.25)
            ring.append(bm.verts.new((px, y, max(0.002, pz))))
        rings.append(ring)

    uv_l = bm.loops.layers.uv.verify()
    for j in range(n_len):
        for i in range(n_rad):
            i1 = (i + 1) % n_rad
            f = bm.faces.new((rings[j][i], rings[j][i1], rings[j + 1][i1], rings[j + 1][i]))
            for lp in f.loops:
                lp[uv_l].uv = ((lp.vert.co.x + 0.30) * 1.5, lp.vert.co.y / length + 0.5)
    bm.faces.new(rings[0][::-1])
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
    body = make_mesh_obj(f"{name}_Body", bm, col, bag_mat, smooth=True)
    body.parent = root

    # 内凹头兜内衬（自然嵌在木乃伊兜帽内，不再像浮在上面的圆垫子）
    bm_c = bmesh.new()
    bmesh.ops.create_icosphere(bm_c, subdivisions=3, radius=1.0,
                               matrix=Matrix.Translation((0.0, -length * 0.40, 0.068 * puffy))
                               @ Matrix.Diagonal((0.15, 0.11, 0.024 * puffy, 1.0)))
    collar = make_mesh_obj(f"{name}_Collar", bm_c, col, liner_mat, smooth=True, auto_uv_scale=2.0)
    collar.parent = root
    return root


def build_stove_station(col, ti_mat, steel_mat, fuel_mat, brass_mat, flame_mat, foil_mat):
    stove_root = bpy.data.objects.new("Interact_Stove", None)
    stove_root.location = (0.255, 1.38, 0.01)
    link_obj(stove_root, col)

    # 1. 炉盘 + 蛛腿 + 锅架爪 + 导气管
    bm_st = bmesh.new()
    bmesh.ops.create_cone(bm_st, cap_ends=True, segments=18, radius1=0.044, radius2=0.036, depth=0.032,
                          matrix=Matrix.Translation((0, 0, 0.056)))
    bmesh.ops.create_cone(bm_st, cap_ends=True, segments=18, radius1=0.026, radius2=0.031, depth=0.022,
                          matrix=Matrix.Translation((0, 0, 0.078)))
    for k in range(3):
        ang = k * (math.tau / 3.0) + 0.35
        rot = Matrix.Rotation(ang, 4, "Z")
        bmesh.ops.create_cube(bm_st, size=1.0,
                              matrix=rot @ Matrix.Translation((0.068, 0, 0.026)) @ Matrix.Rotation(math.radians(32), 4, "Y") @ Matrix.Diagonal((0.095, 0.010, 0.010, 1)))
        bmesh.ops.create_cube(bm_st, size=1.0,
                              matrix=rot @ Matrix.Translation((0.058, 0, 0.092)) @ Matrix.Diagonal((0.074, 0.008, 0.012, 1)))
    stove_body = make_mesh_obj("Stove_Burner", bm_st, col, steel_mat, smooth=True, auto_uv_scale=6.0)
    stove_body.parent = stove_root

    bm_v = bmesh.new()
    bmesh.ops.create_cone(bm_v, cap_ends=True, segments=12, radius1=0.013, radius2=0.013, depth=0.034,
                          matrix=Matrix.Translation((-0.076, -0.02, 0.036)) @ Matrix.Rotation(math.pi * 0.5, 4, "Y"))
    valve = make_mesh_obj("Stove_Valve", bm_v, col, brass_mat, smooth=True)
    valve.parent = stove_root

    # 2. 折叠铝箔挡风板（围在后方和两侧，面向玩家一侧敞开展示炉头和蓝火）
    bm_ws = bmesh.new()
    r_ws, h_ws = 0.155, 0.165
    for k in range(6):
        a0 = math.radians(-16 + k * 35.5)
        a1 = math.radians(-16 + (k + 1) * 35.5)
        vs = [bm_ws.verts.new(p) for p in [
            (math.cos(a0) * r_ws, math.sin(a0) * r_ws, 0.0),
            (math.cos(a1) * r_ws, math.sin(a1) * r_ws, 0.0),
            (math.cos(a1) * r_ws, math.sin(a1) * r_ws, h_ws),
            (math.cos(a0) * r_ws, math.sin(a0) * r_ws, h_ws),
        ]]
        bm_ws.faces.new(vs)
    bmesh.ops.solidify(bm_ws, geom=bm_ws.faces[:], thickness=0.0025)
    ws_obj = make_mesh_obj("Stove_Windscreen", bm_ws, col, foil_mat, smooth=False, auto_uv_scale=4.0)
    ws_obj.parent = stove_root

    # 3. 拉丝钛锅（Prop_Pot）
    pot_root = bpy.data.objects.new("Prop_Pot", None)
    # 保持炉具拾取和共享关系，锅单独放在帐内中央。
    pot_root.location = Vector((0.0, 0.51, 0.016)) - stove_root.location
    pot_root.parent = stove_root
    link_obj(pot_root, col)

    trivet = bmesh.new()
    rubber = make_pbr_mat("Mat_Trivet", (.049,.070,.076,1), roughness=.86)
    bmesh.ops.create_cone(trivet, cap_ends=True, segments=64, radius1=.110, radius2=.108,
                          depth=.010, matrix=Matrix.Translation((0,0,-.007)))
    for j in range(48):
        bmesh.ops.create_cube(trivet, size=1, matrix=Matrix.Rotation(j*math.tau/48,4,'Z')
            @ Matrix.Translation((.077,0,-.002)) @ Matrix.Diagonal((.055,.005,.004,1)))
    pad = make_mesh_obj("Pot_Trivet", trivet, col, rubber, smooth=False)
    pad.parent = pot_root

    bm_pot = bmesh.new()
    segs, r_pot, h_pot = 48, 0.085, 0.112
    profile = [(.074,0),(.080,.002),(.084,.006),(.085,.012),(.085,.020),
               (.084,.022),(.084,.024),(.085,.026),(.085,.102),(.086,.106),
               (.089,.108),(.089,.111),(.087,.112)]
    rings = [[bm_pot.verts.new((math.cos(i / segs * math.tau) * rr, math.sin(i / segs * math.tau) * rr, zz)) for i in range(segs)] for rr, zz in profile]
    uv_p = bm_pot.loops.layers.uv.verify()
    for r_idx in range(len(rings) - 1):
        for i in range(segs):
            i1 = (i + 1) % segs
            f = bm_pot.faces.new((rings[r_idx][i], rings[r_idx][i1], rings[r_idx + 1][i1], rings[r_idx + 1][i]))
            for lp in f.loops:
                ang = math.atan2(lp.vert.co.y, lp.vert.co.x) / math.tau + 0.5
                lp[uv_p].uv = (ang, lp.vert.co.z / h_pot)
    bm_pot.faces.new(rings[0][::-1])
    pot_body = make_mesh_obj("Pot_Body", bm_pot, col, ti_mat, smooth=True)
    pot_body.parent = pot_root

    bm_lid = bmesh.new()
    bmesh.ops.create_cone(bm_lid, cap_ends=True, segments=32, radius1=r_pot + 0.006, radius2=r_pot - 0.002, depth=0.009,
                          matrix=Matrix.Translation((0.0, 0.0, h_pot + 0.004)))
    bmesh.ops.bevel(bm_lid, geom=bm_lid.edges[:], offset=.0018, segments=3, affect='EDGES')
    lid_obj = make_mesh_obj("Pot_Lid", bm_lid, col, ti_mat, smooth=True, auto_uv_scale=4.0)
    lid_obj.parent = pot_root

    grip_mat = make_pbr_mat("Mat_PotGripOrange", (0.90, 0.30, 0.09, 1.0), roughness=0.52)
    bm_h = bmesh.new()
    # 折叠侧耳和提盖把手，内侧留空。
    def handle_bar(x,y,z,w,d,h):
        bmesh.ops.create_cube(bm_h, size=1, matrix=Matrix.Translation((x,y,z))
                              @ Matrix.Diagonal((w,d,h,1)))
    for side in (-1,1):
        handle_bar(.019*side,0,h_pot+.017,.008,.013,.018)
        x = r_pot+.037
        for z in (.041,.084):
            handle_bar(x,.013*side,z,.082,.008,.008)
        handle_bar(x+.037,.013*side,.0625,.009,.008,.046)
    handle_bar(0,0,h_pot+.026,.046,.013,.009)
    bmesh.ops.bevel(bm_h,geom=bm_h.edges[:],offset=.003,segments=3,affect='EDGES')
    h_obj = make_mesh_obj("Pot_Handles", bm_h, col, grip_mat, smooth=False)
    h_obj.parent = pot_root

    # 4. 发光蓝焰环（Prop_Flame）
    bm_fl = bmesh.new()
    for k in range(14):
        a = k / 14 * math.tau
        pos = Vector((math.cos(a) * 0.030, math.sin(a) * 0.030, 0.092))
        rot = Matrix.Rotation(a, 4, "Z") @ Matrix.Rotation(math.radians(38), 4, "Y")
        bmesh.ops.create_cone(bm_fl, cap_ends=True, segments=6, radius1=0.0075, radius2=0.001, depth=0.030,
                              matrix=Matrix.Translation(pos) @ rot)
    flame_obj = make_mesh_obj("Prop_Flame", bm_fl, col, flame_mat, smooth=True)
    flame_obj.parent = stove_root

    # 5. 高山扁气罐 Prop_Fuel_1..4
    can_positions = [
        (-0.24, 1.28, 0.01, 0.3),
        (-0.36, 1.38, 0.01, -0.8),
        (-0.26, 1.47, 0.01, 1.6),
        (-0.40, 1.23, 0.01, -0.5),
    ]
    cans = []
    for idx, (cx, cy, cz, cyaw) in enumerate(can_positions, start=1):
        bm_c = bmesh.new()
        segs_c = 28
        prof = [(0.056, 0.0), (0.057, 0.006), (0.057, 0.048), (0.050, 0.066), (0.034, 0.080), (0.014, 0.087), (0.012, 0.096)]
        c_rings = [[bm_c.verts.new((math.cos(i / segs_c * math.tau) * rr, math.sin(i / segs_c * math.tau) * rr, zz)) for i in range(segs_c)] for rr, zz in prof]
        uv_c = bm_c.loops.layers.uv.verify()
        for r_idx in range(len(c_rings) - 1):
            for i in range(segs_c):
                i1 = (i + 1) % segs_c
                f = bm_c.faces.new((c_rings[r_idx][i], c_rings[r_idx][i1], c_rings[r_idx + 1][i1], c_rings[r_idx + 1][i]))
                for lp in f.loops:
                    ang = math.atan2(lp.vert.co.y, lp.vert.co.x) / math.tau + 0.5
                    lp[uv_c].uv = (ang, lp.vert.co.z / 0.086)
        bm_c.faces.new(c_rings[0][::-1])
        bm_c.faces.new(c_rings[-1])
        cobj = make_mesh_obj(f"Prop_Fuel_{idx}", bm_c, col, fuel_mat, smooth=True)
        cobj.location = (cx, cy, cz)
        cobj.rotation_euler = (0, 0, cyaw)
        cans.append(cobj)

    return stove_root, cans


def build_hanging_lamp(col, body_mat, strap_mat, lens_mat):
    root = bpy.data.objects.new("Interact_Lamp_Hook", None)
    root.location = (0.0, 0.16, 1.15)
    link_obj(root, col)

    bm_cord = bmesh.new()
    bmesh.ops.create_cone(bm_cord, cap_ends=True, segments=8, radius1=0.004, radius2=0.004, depth=0.11,
                          matrix=Matrix.Translation((0, 0, 0.055)))
    cord = make_mesh_obj("Lamp_Cord", bm_cord, col, strap_mat, smooth=True)
    cord.parent = root

    bm_b = bmesh.new()
    bmesh.ops.create_cone(bm_b, cap_ends=True, segments=22, radius1=0.046, radius2=0.028, depth=0.044,
                          matrix=Matrix.Translation((0, 0, -0.014)))
    body = make_mesh_obj("Lamp_Housing", bm_b, col, body_mat, smooth=True)
    body.parent = root
    body.visible_shadow = False

    bm_g = bmesh.new()
    bmesh.ops.create_uvsphere(bm_g, u_segments=22, v_segments=12, radius=0.043,
                              matrix=Matrix.Translation((0, 0, -0.042)) @ Matrix.Diagonal((1.0, 1.0, 0.72, 1.0)))
    bulb = make_mesh_obj("Lamp_Bulb", bm_g, col, lens_mat, smooth=True)
    bulb.parent = root
    bulb.visible_shadow = False
    return root


def build_wet_clothes(col, wet_mat, cord_mat):
    """Interact_WetClothes：拉高至顶拱下方，搭着柔软皱褶的潮湿冲锋衣和弯曲羊毛袜，不遮挡前门视野。"""
    root = bpy.data.objects.new("Interact_WetClothes", None)
    root.location = (0.0, 0.42, 1.02)
    link_obj(root, col)

    # 横向晾衣伞绳
    bm_r = bmesh.new()
    n = 16
    pts = [Vector((-0.56 + 1.12 * (k / n), 0.0, -0.036 * math.sin(k / n * math.pi))) for k in range(n + 1)]
    prev = None
    for p in pts:
        ring = [bm_r.verts.new(p + Vector((0, math.cos(a) * 0.0032, math.sin(a) * 0.0032))) for a in np.linspace(0, math.tau, 6, endpoint=False)]
        if prev:
            for s in range(6):
                s1 = (s + 1) % 6
                bm_r.faces.new((prev[s], prev[s1], ring[s1], ring[s]))
        prev = ring
    cord = make_mesh_obj("Drying_Cord", bm_r, col, cord_mat, smooth=True)
    cord.parent = root

    # 搭在绳左侧的潮湿深海蓝冲锋衣（偏左 x=-0.26，不挡中路门视野）
    bm_cl = bmesh.new()
    nu, nv = 16, 16
    grid = [[None] * (nv + 1) for _ in range(nu + 1)]
    for i in range(nu + 1):
        u = i / nu - 0.5
        for j in range(nv + 1):
            v = j / nv
            arc = (v - 0.5) * 2.0
            x = -0.26 + u * 0.26 * (1.0 + 0.12 * abs(arc))
            y = 0.028 * math.sin(arc * math.pi * 0.5) + 0.014 * math.sin(u * 13.0) * abs(arc)
            z = -0.032 - 0.21 * (abs(arc) ** 1.2) + 0.010 * math.cos(u * 11.0) * abs(arc)
            grid[i][j] = bm_cl.verts.new((x, y, z))
    for i in range(nu):
        for j in range(nv):
            bm_cl.faces.new((grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]))
    bmesh.ops.solidify(bm_cl, geom=bm_cl.faces[:], thickness=0.005)
    jacket = make_mesh_obj("Wet_Jacket", bm_cl, col, wet_mat, smooth=True, auto_uv_scale=3.0)
    jacket.parent = root

    # 挂在绳右侧的深炭灰酒红厚羊毛登山袜（真实户外羊毛配色 + 丰满立体）
    sock_mat = make_pbr_mat("Mat_WoolSock", (0.28, 0.18, 0.17, 1.0), roughness=0.92)
    for idx, sx in enumerate((0.20, 0.29)):
        bm_s = bmesh.new()
        curve = [
            Vector((sx, 0.0, -0.024)),
            Vector((sx + 0.004, 0.005, -0.068)),
            Vector((sx + 0.008, 0.002, -0.120)),
            Vector((sx + 0.015, -0.004, -0.158)),
            Vector((sx + 0.044, 0.004, -0.176)),
            Vector((sx + 0.072, 0.008, -0.178)),
        ]
        radii = [0.022, 0.026, 0.025, 0.027, 0.024, 0.016]
        s_rings = []
        for p, r in zip(curve, radii):
            s_rings.append([bm_s.verts.new(p + Vector((math.cos(a) * r, math.sin(a) * r * 0.65, 0 if p != curve[-1] else math.sin(a) * r * 0.5))) for a in np.linspace(0, math.tau, 10, endpoint=False)])
        for k in range(len(s_rings) - 1):
            for s in range(10):
                s1 = (s + 1) % 10
                bm_s.faces.new((s_rings[k][s], s_rings[k][s1], s_rings[k + 1][s1], s_rings[k + 1][s]))
        bm_s.faces.new(s_rings[-1])
        sock = make_mesh_obj(f"Wet_Sock_{idx}", bm_s, col, sock_mat, smooth=True, auto_uv_scale=4.0)
        sock.rotation_euler = (0, 0, math.radians(14 if idx == 0 else -10))
        sock.parent = root
    return root


def _make_pack_body(bm, height, rx_base, ry_base, top_flare=0.025):
    nz_p, na_p = 18, 24
    p_rings = []
    for j in range(nz_p + 1):
        t = j / nz_p
        z = t * height
        s = .92 + .06*math.sin(t*math.pi) - .12*math.exp(-(t/.1)**2)
        rx = (rx_base + top_flare * t) * s
        ry = (ry_base + 0.015 * math.sin(t * math.pi)) * s
        ring = []
        for i in range(na_p):
            a = i / na_p * math.tau
            ca, sa = math.cos(a), math.sin(a)
            px = math.copysign(abs(ca) ** 0.54, ca) * rx
            py = math.copysign(abs(sa) ** 0.54, sa) * ry
            ring.append(bm.verts.new((px, py, z)))
        p_rings.append(ring)
    for j in range(nz_p):
        for i in range(na_p):
            i1 = (i + 1) % na_p
            bm.faces.new((p_rings[j][i], p_rings[j][i1], p_rings[j + 1][i1], p_rings[j + 1][i]))
    bm.faces.new(p_rings[0][::-1])
    bm.faces.new(p_rings[-1])


def build_backpack_and_kits(col, pack_mat, pack_light_mat, pack_heavy_mat, strap_mat, med_mat, repair_mat, metal_mat, bottle_mat, food_mat, sat_mat, sat_led_mat, grip_rubber_mat):
    # 1A. 轻量 25L 紧凑越野日包（Prop_Backpack_Light：无顶包、干练紧身）
    pack_light = bpy.data.objects.new("Prop_Backpack_Light", None)
    pack_light.location = (-0.64, 0.72, 0.02)
    pack_light.rotation_euler = (math.radians(-14), math.radians(15), math.radians(-34))
    link_obj(pack_light, col)
    bm_plg = bmesh.new()
    _make_pack_body(bm_plg, height=0.36, rx_base=0.115, ry_base=0.072, top_flare=-0.010)
    pl_mesh = make_mesh_obj("Backpack_Light_Main", bm_plg, col, pack_light_mat, smooth=True, auto_uv_scale=5.2)
    pl_mesh.parent = pack_light
    bm_pls = bmesh.new()
    for sz in (0.14, 0.25):
        bmesh.ops.create_cube(bm_pls, size=1.0, matrix=Matrix.Translation((0, -0.078, sz)) @ Matrix.Diagonal((0.18, 0.008, 0.012, 1.0)))
    pl_straps = make_mesh_obj("Backpack_Light_Straps", bm_pls, col, strap_mat, smooth=False)
    pl_straps.parent = pack_light

    # 1B. 标准 55L 高山登山包（Prop_Backpack_Normal）
    pack_norm = bpy.data.objects.new("Prop_Backpack_Normal", None)
    pack_norm.location = (-0.62, 0.72, 0.02)
    pack_norm.rotation_euler = (math.radians(-12), math.radians(14), math.radians(-36))
    link_obj(pack_norm, col)
    bm_pk = bmesh.new()
    _make_pack_body(bm_pk, height=0.48, rx_base=0.145, ry_base=0.105, top_flare=0.025)
    pk_body = make_mesh_obj("Backpack_Normal_Main", bm_pk, col, pack_mat, smooth=True, auto_uv_scale=4.5)
    pk_body.parent = pack_norm
    bm_lid = bmesh.new()
    bmesh.ops.create_uvsphere(bm_lid, u_segments=24, v_segments=14, radius=1.0,
                              matrix=Matrix.Translation((0, 0.0, 0.469)) @ Matrix.Diagonal((0.165, 0.125, 0.068, 1.0)))
    for vt in bm_lid.verts:
        if vt.co.z < 0.45:
            vt.co.z = 0.45 + (vt.co.z - 0.45) * 0.25
    lid = make_mesh_obj("Backpack_Normal_Lid", bm_lid, col, pack_mat, smooth=True, auto_uv_scale=4.8)
    lid.parent = pack_norm
    bm_st = bmesh.new()
    for sx in (-0.072, 0.072):
        bmesh.ops.create_cube(bm_st, size=1.0, matrix=Matrix.Translation((sx, -0.121, 0.30)) @ Matrix.Diagonal((0.020, 0.010, 0.34, 1.0)))
    for sz in (0.18, 0.35):
        bmesh.ops.create_cube(bm_st, size=1.0, matrix=Matrix.Translation((0, -0.121, sz)) @ Matrix.Diagonal((0.26, 0.010, 0.018, 1.0)))
    for sx in (-.072,.072):
        bmesh.ops.create_cube(bm_st,size=1,matrix=Matrix.Translation((sx,-.127,.341))
                              @ Matrix.Diagonal((.039,.019,.041,1)))
    bmesh.ops.bevel(bm_st,geom=bm_st.edges[:],offset=.002,segments=2,affect="EDGES")
    straps = make_mesh_obj("Backpack_Normal_Straps", bm_st, col, strap_mat, smooth=False)
    straps.parent = pack_norm

    # 1C. 重装 75L 远征大包（Prop_Backpack_Heavy：高耸饱满+外挂卷垫+两侧鼓囊副包）
    pack_heavy = bpy.data.objects.new("Prop_Backpack_Heavy", None)
    pack_heavy.location = (-0.61, 0.72, 0.02)
    pack_heavy.rotation_euler = (math.radians(-10), math.radians(12), math.radians(-38))
    link_obj(pack_heavy, col)
    bm_ph = bmesh.new()
    _make_pack_body(bm_ph, height=0.58, rx_base=0.175, ry_base=0.132, top_flare=0.032)
    ph_body = make_mesh_obj("Backpack_Heavy_Main", bm_ph, col, pack_heavy_mat, smooth=True, auto_uv_scale=4.2)
    ph_body.parent = pack_heavy
    bm_hlid = bmesh.new()
    bmesh.ops.create_uvsphere(bm_hlid, u_segments=24, v_segments=14, radius=1.0,
                              matrix=Matrix.Translation((0, 0.012, 0.59)) @ Matrix.Diagonal((0.20, 0.155, 0.085, 1.0)))
    for vt in bm_hlid.verts:
        if vt.co.z < 0.55:
            vt.co.z = 0.55 + (vt.co.z - 0.55) * 0.25
    hlid = make_mesh_obj("Backpack_Heavy_Lid", bm_hlid, col, pack_heavy_mat, smooth=True, auto_uv_scale=4.5)
    hlid.parent = pack_heavy
    # 重装包外挂横卷备用防潮垫/睡袋卷（朝向帐内面，极具重装辨识度）
    roll_mat = make_pbr_mat("Mat_HeavyRoll", (0.72, 0.42, 0.16, 1.0), roughness=0.72)
    bm_hr = bmesh.new()
    bmesh.ops.create_cone(bm_hr, cap_ends=True, segments=20, radius1=0.056, radius2=0.056, depth=0.36,
                          matrix=Matrix.Translation((0, -0.152, 0.44)) @ Matrix.Rotation(math.pi * 0.5, 4, "Y"))
    hroll = make_mesh_obj("Backpack_Heavy_Roll", bm_hr, col, roll_mat, smooth=True, auto_uv_scale=3.0)
    hroll.parent = pack_heavy
    # 两侧鼓囊外挂副包 + 绷紧压缩织带
    bm_hs = bmesh.new()
    for sx in (-0.185, 0.185):
        bmesh.ops.create_uvsphere(bm_hs, u_segments=14, v_segments=10, radius=1.0,
                                  matrix=Matrix.Translation((sx, 0.0, 0.24)) @ Matrix.Diagonal((0.055, 0.072, 0.145, 1.0)))
    hsides = make_mesh_obj("Backpack_Heavy_SidePockets", bm_hs, col, pack_heavy_mat, smooth=True, auto_uv_scale=5.0)
    hsides.parent = pack_heavy
    bm_hst = bmesh.new()
    for sx in (-0.095, 0.095):
        bmesh.ops.create_cube(bm_hst, size=1.0, matrix=Matrix.Translation((sx, -0.142, 0.32)) @ Matrix.Diagonal((0.024, 0.012, 0.42, 1.0)))
    for sz in (0.16, 0.30, 0.44):
        bmesh.ops.create_cube(bm_hst, size=1.0, matrix=Matrix.Translation((0, -0.138, sz)) @ Matrix.Diagonal((0.34, 0.012, 0.022, 1.0)))
    hstraps = make_mesh_obj("Backpack_Heavy_Straps", bm_hst, col, strap_mat, smooth=False)
    hstraps.parent = pack_heavy

    # 1D. 独立水壶（Prop_WaterBottle_1 / Prop_WaterBottle_2，均置于睡袋脚前方干净地板，零穿模）
    bottles = []
    for idx, (bx, by, br, col_m) in enumerate([
        (-0.38, 0.56, 0.0, bottle_mat),
        (-0.39, 0.72, 0.35, make_pbr_mat("Mat_WaterBottle2", (0.62, 0.66, 0.70, 1.0), metallic=0.72, roughness=0.28)),
    ], start=1):
        bm_bt = bmesh.new()
        profile = [(0,.026),(.004,.030),(.034,.030),(.066,.022),(.144,.022),
                   (.162,.029),(.191,.029),(.211,.019),(.222,.019)]
        last = None
        for z,r in profile:
            ring = [bm_bt.verts.new((r*math.cos(i*math.tau/24),r*math.sin(i*math.tau/24),z)) for i in range(24)]
            if last:
                for i in range(24):
                    bm_bt.faces.new((last[i-1],last[i],ring[i],ring[i-1]))
            last = ring
        bm_bt.faces.new(last)
        cap = bmesh.new()
        for z,r,h in [(.218,.021,.016),(.232,.009,.014),(.108,.0225,.069)]:
            bmesh.ops.create_cone(cap,cap_ends=True,segments=24,radius1=r,radius2=r,depth=h,
                                  matrix=Matrix.Translation((0,0,z)))
        lid = make_mesh_obj(f"Flask_Cap_{idx}",cap,col,strap_mat,smooth=False)
        bt = make_mesh_obj(f"Prop_WaterBottle_{idx}", bm_bt, col, col_m, smooth=True)
        bt.location = (bx, by, 0.02)
        bt.rotation_euler = (0, 0, br)
        lid.parent = bt
        bottles.append(bt)

    # 2. 醒目红白十字急救包（Interact_Medkit）
    med_root = bpy.data.objects.new("Interact_Medkit", None)
    med_root.location = (-0.28, 0.66, 0.044)
    med_root.rotation_euler = (0, 0, math.radians(20))
    link_obj(med_root, col)

    bm_m = bmesh.new()
    bmesh.ops.create_cube(bm_m, size=1.0, matrix=Matrix.Diagonal((0.18, 0.135, 0.068, 1.0)))
    bmesh.ops.bevel(bm_m, geom=bm_m.edges[:], offset=0.012, segments=3, affect="EDGES")
    uv_m = bm_m.loops.layers.uv.verify()
    for f in bm_m.faces:
        if f.normal.z > 0.55:
            for lp in f.loops:
                lp[uv_m].uv = (lp.vert.co.x / 0.18 + 0.5, lp.vert.co.y / 0.135 + 0.5)
        else:
            for lp in f.loops:
                lp[uv_m].uv = (0.04, 0.04)
    med_mesh = make_mesh_obj("Medkit_Pouch", bm_m, col, med_mat, smooth=True)
    med_mesh.parent = med_root

    # 3. 维修工具卷袋 + 大力银胶带 + 折叠登山杖（Interact_RepairKit）
    rep_root = bpy.data.objects.new("Interact_RepairKit", None)
    rep_root.location = (-0.42, 0.90, 0.046)
    rep_root.rotation_euler = (0, 0, math.radians(-14))
    link_obj(rep_root, col)

    bm_rp = bmesh.new()
    bmesh.ops.create_cone(bm_rp, cap_ends=True, segments=20, radius1=0.044, radius2=0.044, depth=0.19,
                          matrix=Matrix.Rotation(math.pi * 0.5, 4, "Y"))
    rep_roll = make_mesh_obj("Repair_Roll", bm_rp, col, repair_mat, smooth=True, auto_uv_scale=4.0)
    rep_roll.parent = rep_root

    bm_tp = bmesh.new()
    bmesh.ops.create_cone(bm_tp, cap_ends=True, segments=24, radius1=0.046, radius2=0.046, depth=0.038,
                          matrix=Matrix.Translation((0.085, -0.055, -0.015)))
    tape = make_mesh_obj("Repair_DuctTape", bm_tp, col, metal_mat, smooth=True)
    tape.parent = rep_root

    bm_pl = bmesh.new()
    bmesh.ops.create_cone(bm_pl, cap_ends=True, segments=10, radius1=0.008, radius2=0.007, depth=0.62,
                          matrix=Matrix.Translation((-0.05, 0.02, 0.11)) @ Matrix.Rotation(math.radians(66), 4, "Y"))
    pole = make_mesh_obj("Repair_TrekPole", bm_pl, col, strap_mat, smooth=True)
    pole.parent = rep_root

    # 4. 压缩食品口粮袋堆（Prop_Food_1..3：按背包食品余量逐袋减少，点击可干吃/煮食）
    food_configs = [
        (-0.18, 0.49, 0.018, 0.18, 0.0),
        (-0.15, 0.51, 0.041, -0.14, 0.04),
        (-0.20, 0.49, 0.065, 0.42, -0.05),
    ]
    foods = []
    for idx, (fx, fy, fz, fyaw, ftilt) in enumerate(food_configs, start=1):
        bm_fd = bmesh.new()
        bmesh.ops.create_cube(bm_fd, size=1.0, matrix=Matrix.Diagonal((0.125, 0.088, 0.022, 1.0)))
        bmesh.ops.subdivide_edges(bm_fd,edges=list(bm_fd.edges),cuts=8,use_grid_fill=True)
        for vert in bm_fd.verts:
            x,y,z = vert.co
            pinched = min(1,max(0,(.040-abs(y))/.016))
            vert.co.z *= .13 + .87*pinched + .06*math.sin(264*x+181*y)
            vert.co.y += .001*math.sin(230*x)

        uv_fd = bm_fd.loops.layers.uv.verify()
        for f in bm_fd.faces:
            for lp in f.loops:
                lp[uv_fd].uv = (lp.vert.co.x / 0.125 + 0.5, lp.vert.co.y / 0.088 + 0.5)
        fobj = make_mesh_obj(f"Prop_Food_{idx}", bm_fd, col, food_mat, smooth=True)
        fobj.location = (fx, fy, fz)
        fobj.rotation_euler = (ftilt, 0.0, fyaw)
        foods.append(fobj)

    # 5. 橘色卫星通信器（Interact_SatPhone：摆在地图左前角，带黑天线与发光绿灯）
    sat_root = bpy.data.objects.new("Interact_SatPhone", None)
    sat_root.location = (0.18, 0.45, 0.032)
    sat_root.rotation_euler = (0, 0, math.radians(-26))
    link_obj(sat_root, col)
    bm_sat = bmesh.new()
    bmesh.ops.create_cube(bm_sat, size=1.0, matrix=Matrix.Diagonal((0.064, 0.112, 0.028, 1.0)))
    bmesh.ops.bevel(bm_sat, geom=bm_sat.edges[:], offset=0.006, segments=2, affect="EDGES")
    sat_body = make_mesh_obj("SatPhone_Body", bm_sat, col, sat_mat, smooth=True)
    sat_body.parent = sat_root
    bm_ant = bmesh.new()
    # 黑色屏幕 + 短粗卫星天线
    bmesh.ops.create_cube(bm_ant, size=1.0, matrix=Matrix.Translation((0, 0.012, 0.015)) @ Matrix.Diagonal((0.046, 0.056, 0.004, 1.0)))
    bmesh.ops.create_cone(bm_ant, cap_ends=True, segments=10, radius1=0.007, radius2=0.0055, depth=0.075,
                          matrix=Matrix.Translation((0.020, 0.085, 0.002)) @ Matrix.Rotation(math.pi * 0.5, 4, "X"))
    sat_parts = make_mesh_obj("SatPhone_AntScreen", bm_ant, col, strap_mat, smooth=True)
    sat_parts.parent = sat_root
    bm_led = bmesh.new()
    bmesh.ops.create_uvsphere(bm_led, u_segments=10, v_segments=8, radius=0.0045,
                              matrix=Matrix.Translation((-0.016, -0.030, 0.016)))
    sat_led = make_mesh_obj("SatPhone_LED", bm_led, col, sat_led_mat, smooth=True)
    sat_led.parent = sat_root

    # 6. 防滑套 / 简易冰爪（Prop_Grip：摆在右前门坎旁，橡胶套+精钢冰齿）
    grip_root = bpy.data.objects.new("Prop_Grip", None)
    grip_root.location = (0.31, 0.86, 0.025)
    grip_root.rotation_euler = (0, 0, math.radians(18))
    link_obj(grip_root, col)
    bm_gr = bmesh.new()
    bm_gt = bmesh.new()
    for ox, oy, oz, yaw in [(-0.045, 0.0, 0.0, 0.12), (0.048, -0.02, 0.0, -0.18)]:
        rot = Matrix.Translation((ox, oy, oz)) @ Matrix.Rotation(yaw, 4, "Z")
        # 黑色弹性橡胶冰爪环
        bmesh.ops.create_cone(bm_gr, cap_ends=False, segments=18, radius1=0.048, radius2=0.044, depth=0.024,
                              matrix=rot @ Matrix.Diagonal((0.78, 1.45, 1.0, 1.0)))
        # 底部 6 颗闪烁金属防滑钢齿
        for tx in (-0.024, 0.024):
            for ty in (-0.045, 0.0, 0.045):
                bmesh.ops.create_cone(bm_gt, cap_ends=True, segments=6, radius1=0.006, radius2=0.001, depth=0.016,
                                      matrix=rot @ Matrix.Translation((tx, ty, 0.018)))
    grip_band = make_mesh_obj("Grip_Harness", bm_gr, col, grip_rubber_mat, smooth=True)
    grip_band.parent = grip_root
    grip_teeth = make_mesh_obj("Grip_Spikes", bm_gt, col, metal_mat, smooth=False)
    grip_teeth.parent = grip_root

    return {
        "light": pack_light, "normal": pack_norm, "heavy": pack_heavy,
        "bottles": bottles, "medkit": med_root, "repair": rep_root,
        "foods": foods, "sat": sat_root, "grip": grip_root,
    }


def build_map_and_journal(col, map_mat, journal_mat, compass_mat):
    """Interact_MapJournal：正前方平摊微拱的秦岭等高线地图 + 帆布手记本 + 指北针，坐姿主视角最核心的视觉焦点之一。"""
    root = bpy.data.objects.new("Interact_MapJournal", None)
    root.location = (0.03, 0.185, 0.006)
    root.rotation_euler = (0, 0, math.radians(8))
    link_obj(root, col)

    bm = bmesh.new()
    nx, ny = 18, 14
    w, l = 0.42, 0.294
    grid = [[None] * (ny + 1) for _ in range(nx + 1)]
    for i in range(nx + 1):
        u = i / nx
        for j in range(ny + 1):
            v = j / ny
            x = (u - 0.5) * w
            y = (v - 0.5) * l
            fold_x = 0.004 * math.exp(-((u - 0.5) ** 2) / 0.004)
            curl = 0.003 * ((u - 0.5) ** 2 + (v - 0.5) ** 2) * 3.0
            grid[i][j] = bm.verts.new((x, y, 0.003 + fold_x + curl))
    uv_l = bm.loops.layers.uv.verify()
    for i in range(nx):
        for j in range(ny):
            f = bm.faces.new((grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]))
            for lp in f.loops:
                lp[uv_l].uv = (lp.vert.co.x / w + 0.5, lp.vert.co.y / l + 0.5)
    map_obj = make_mesh_obj("Topo_Map", bm, col, map_mat, smooth=True)
    map_obj.parent = root

    bm_j = bmesh.new()
    bmesh.ops.create_cube(bm_j, size=1.0,
                          matrix=Matrix.Translation((0.16, -0.09, 0.018)) @ Matrix.Rotation(math.radians(-16), 4, "Z")
                          @ Matrix.Diagonal((0.13, 0.17, 0.024, 1.0)))
    bmesh.ops.bevel(bm_j, geom=bm_j.edges[:], offset=0.004, segments=2, affect="EDGES")
    j_obj = make_mesh_obj("Field_Journal", bm_j, col, journal_mat, smooth=True)
    j_obj.parent = root

    bm_cp = bmesh.new()
    bmesh.ops.create_cone(bm_cp, cap_ends=True, segments=24, radius1=0.030, radius2=0.030, depth=0.012,
                          matrix=Matrix.Translation((-0.13, 0.06, 0.016)))
    cp_obj = make_mesh_obj("Map_Compass", bm_cp, col, compass_mat, smooth=False)
    bm_detail = bmesh.new()
    for j in range(16):
        a = j*math.tau/16
        bmesh.ops.create_cube(bm_detail,size=1,matrix=Matrix.Translation((-.13,.06,.023))
            @ Matrix.Rotation(a,4,'Z') @ Matrix.Translation((0,.024,0))
            @ Matrix.Diagonal((.0017,.008 if j%4==0 else .004,.002,1)))
    for x in (-.050,.046):
        bmesh.ops.create_cube(bm_detail,size=1,matrix=Matrix.Translation((.16,-.09,.018))
            @ Matrix.Rotation(math.radians(-16),4,'Z') @ Matrix.Translation((x,0,0))
            @ Matrix.Diagonal((.008,.172,.026,1)))
    trim = make_mesh_obj("Journal_Trim",bm_detail,col,make_pbr_mat("Mat_JournalTrim",(.042,.041,.036,1)),smooth=False)
    trim.parent = root
    needle = bmesh.new()
    needle.faces.new([needle.verts.new(pt) for pt in [(-.135,.044,.024),(-.125,.048,.024),(-.125,.082,.024)]])
    obj = make_mesh_obj("Map_North",needle,col,make_pbr_mat("Mat_North",(.9,.052,.015,1)),smooth=False)
    obj.parent = root
    cp_obj.parent = root
    return root


def build_pack_peg_and_tear(col, peg_mat, tear_mat, rope_mat):
    """门右侧地钉袋（收帐）、盘好的登山协作绳，以及贴合右前帐顶曲面的破损裂口。"""
    peg_root = bpy.data.objects.new("Interact_PackPeg", None)
    peg_root.location = (0.50, 0.90, 0.05)
    peg_root.rotation_euler = (0, 0, math.radians(-24))
    link_obj(peg_root, col)

    bm_pg = bmesh.new()
    bmesh.ops.create_cone(bm_pg, cap_ends=True, segments=16, radius1=0.032, radius2=0.026, depth=0.19,
                          matrix=Matrix.Rotation(math.pi * 0.5, 4, "Y"))
    pg_bag = make_mesh_obj("Peg_Pouch", bm_pg, col, peg_mat, smooth=True)
    pg_bag.parent = peg_root

    red_al = make_pbr_mat("Mat_RedPeg", (0.86, 0.16, 0.12, 1.0), metallic=0.78, roughness=0.28)
    bm_al = bmesh.new()
    for dy in (-0.014, 0.0, 0.014):
        bmesh.ops.create_cube(bm_al, size=1.0,
                              matrix=Matrix.Translation((0.105, dy, 0.0)) @ Matrix.Diagonal((0.052, 0.007, 0.007, 1.0)))
    pegs = make_mesh_obj("Aluminum_Pegs", bm_al, col, red_al, smooth=False)
    pegs.parent = peg_root

    # 盘在门右边的鲜黄高山协作绳（增加右前景层次感）
    bm_rp = bmesh.new()
    n_turns = 3.5
    steps = 72
    prev_ring = None
    for k in range(steps + 1):
        t = k / steps
        ang = t * n_turns * math.tau
        rad = 0.085 + 0.012 * math.sin(t * math.pi * 3.0)
        z = 0.012 + 0.016 * (k // 20)
        p = Vector((0.54 + math.cos(ang) * rad, 0.64 + math.sin(ang) * rad, z))
        r = 0.0085
        tx = Vector((-math.sin(ang), math.cos(ang), 0)).normalized()
        up = Vector((0, 0, 1))
        nrm = tx.cross(up).normalized()
        ring = [bm_rp.verts.new(p + (nrm * math.cos(a) + up * math.sin(a)) * r) for a in np.linspace(0, math.tau, 8, endpoint=False)]
        if prev_ring:
            for s in range(8):
                s1 = (s + 1) % 8
                bm_rp.faces.new((prev_ring[s], prev_ring[s1], ring[s1], ring[s]))
        prev_ring = ring
    rope_obj = make_mesh_obj("Prop_ClimbRope", bm_rp, col, rope_mat, smooth=True, auto_uv_scale=6.0)

    # 紧贴右侧内帐曲面的撕裂修补裂口（Tent_Tear）
    bm_t = bmesh.new()
    nu_t, nv_t = 6, 6
    gt = [[None] * (nv_t + 1) for _ in range(nu_t + 1)]
    for i in range(nu_t + 1):
        u = 0.72 + 0.14 * (i / nu_t)
        for j in range(nv_t + 1):
            v = 0.60 + 0.15 * (j / nv_t)
            p = tent_dome_surface(u, v, height=1.12, half_w=0.83, half_l=1.10)
            gt[i][j] = bm_t.verts.new(p)
    uv_t = bm_t.loops.layers.uv.verify()
    for i in range(nu_t):
        for j in range(nv_t):
            f = bm_t.faces.new((gt[i][j], gt[i][j + 1], gt[i + 1][j + 1], gt[i + 1][j]))
            for lp, uv in zip(f.loops, [(i / nu_t, j / nv_t), (i / nu_t, (j + 1) / nv_t), ((i + 1) / nu_t, (j + 1) / nv_t), ((i + 1) / nu_t, j / nv_t)]):
                lp[uv_t].uv = uv
    tear_obj = make_mesh_obj("Tent_Tear", bm_t, col, tear_mat, smooth=True)
    return peg_root, tear_obj, rope_obj


def build_teammate_slot(col, pad_mat, bag_mat, liner_mat):
    slot = bpy.data.objects.new("Interact_Mate_Slot", None)
    link_obj(slot, col)
    pad = build_sleeping_pad("Mate_SleepingPad", col, 0.48, -0.22, pad_mat)
    pad.parent = slot
    bag = build_sleeping_bag("Mate_SleepingBag", col, 0.48, -0.22, bag_mat, liner_mat, puffy=1.02, yaw=math.radians(4))
    bag.parent = slot
    return slot


# ─────────────────────────────────────────────────────────────
# 5. 预览布景与电影感暖冷对比布光
# ─────────────────────────────────────────────────────────────
def build_preview_stage(col):
    # 门外雪山斜坡 + 远峰剪影
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=28, y_segments=22, size=7.0,
                          matrix=Matrix.Translation((0.0, 5.4, -0.12)))
    for vt in bm.verts:
        d = max(0.0, vt.co.y - 1.95)
        vt.co.z += 0.28 * math.sin(vt.co.x * 0.85) * min(1.0, d * 0.28) + 0.16 * d + 0.10 * math.cos(vt.co.x * 2.0 + vt.co.y)
    ext_snow = make_pbr_mat("Mat_ExtSnow", (0.55, 0.68, 0.85, 1.0), roughness=0.84)
    make_mesh_obj("Preview_SnowSlope", bm, col, ext_snow, smooth=True)

    # 门外飘雪微粒
    bm_sn = bmesh.new()
    rng = np.random.default_rng(101)
    for _ in range(110):
        sx, sy, sz = rng.uniform(-1.7, 1.7), rng.uniform(1.92, 4.6), rng.uniform(0.06, 1.45)
        bmesh.ops.create_icosphere(bm_sn, subdivisions=1, radius=rng.uniform(0.005, 0.013), matrix=Matrix.Translation((sx, sy, sz)))
    flake_mat = make_pbr_mat("Mat_SnowFlakes", (0.92, 0.96, 1.0, 1.0), emission=(0.75, 0.88, 1.0), emission_strength=1.5)
    make_mesh_obj("Preview_SnowFlakes", bm_sn, col, flake_mat, smooth=False)

    # 1. 帐顶暖黄营地灯主光源（位于灯泡正下方 z=1.02，绝不被灯罩遮挡！）
    ld_lamp = bpy.data.lights.new("Light_TentLamp", type="POINT")
    ld_lamp.energy = 68.0
    ld_lamp.color = (1.0, 0.72, 0.40)
    ld_lamp.shadow_soft_size = 0.16
    o_lamp = bpy.data.objects.new("Light_TentLamp", ld_lamp)
    o_lamp.location = (0.0, 0.16, 1.02)
    link_obj(o_lamp, col)

    # 2. 账壁漫反射暖橙反弹柔光（模拟灯光在橙/蓝帐顶二次散射的包裹感）
    ld_fill = bpy.data.lights.new("Light_WarmBounce", type="AREA")
    ld_fill.energy = 26.0
    ld_fill.color = (1.0, 0.64, 0.34)
    ld_fill.size = 0.95
    o_fill = bpy.data.objects.new("Light_WarmBounce", ld_fill)
    o_fill.location = (-0.08, -0.25, 0.88)
    o_fill.rotation_euler = (math.radians(16), 0, 0)
    link_obj(o_fill, col)

    # 3. 门厅炉头蓝火光（照亮钛锅烧蓝质感、挡风板高光与气罐标签）
    ld_flame = bpy.data.lights.new("Light_StoveFlame", type="POINT")
    ld_flame.energy = 12.0
    ld_flame.color = (0.34, 0.72, 1.0)
    ld_flame.shadow_soft_size = 0.08
    o_flame = bpy.data.objects.new("Light_StoveFlame", ld_flame)
    o_flame.location = (0.04, 1.32, 0.24)
    link_obj(o_flame, col)

    # 4. 门外冷蓝高海拔雪夜月光（从拉链门缝斜灌进来形成暖冷对比）
    ld_moon = bpy.data.lights.new("Light_AlpineMoon", type="AREA")
    ld_moon.energy = 95.0
    ld_moon.color = (0.42, 0.68, 1.0)
    ld_moon.size = 1.8
    o_moon = bpy.data.objects.new("Light_AlpineMoon", ld_moon)
    o_moon.location = (0.18, 2.95, 1.32)
    o_moon.rotation_euler = (math.radians(-62), 0, math.radians(172))
    link_obj(o_moon, col)

    world = bpy.data.worlds.new("AlpineNightWorld")
    bpy.context.scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.03, 0.065, 0.135, 1.0)
        bg.inputs["Strength"].default_value = 0.9


def make_camera(name, col, loc, target, lens=21.0):
    cd = bpy.data.cameras.new(name)
    cd.lens = lens
    cd.clip_start = 0.03
    cd.clip_end = 50.0
    cam = bpy.data.objects.new(name, cd)
    cam.location = loc
    cam.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    link_obj(cam, col)
    return cam


def main():
    args = parse_args()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene

    col_export = bpy.data.collections.new("TentInterior_Export")
    col_preview = bpy.data.collections.new("PreviewOnly")
    scene.collection.children.link(col_export)
    scene.collection.children.link(col_preview)

    tex = generate_textures()

    mat_alpine = make_pbr_mat("Mat_TentAlpine", color_tex=tex["alpine_col"], normal_tex=tex["ripstop_nrm"],
                              normal_strength=0.42, rough_tex=tex["ripstop_rough"], double_sided=True)
    mat_normal = make_pbr_mat("Mat_TentNormal", color_tex=tex["normal_col"], normal_tex=tex["ripstop_nrm"],
                              normal_strength=0.42, rough_tex=tex["ripstop_rough"], double_sided=True)
    mat_floor = make_pbr_mat("Mat_BathtubFloor", color_tex=tex["floor_col"], normal_tex=tex["floor_nrm"],
                             normal_strength=0.85, roughness=0.48)
    mat_pole = make_pbr_mat("Mat_CarbonPole", (0.12, 0.13, 0.15, 1.0), metallic=0.45, roughness=0.35)
    mat_pocket = make_pbr_mat("Mat_MeshPocket", color_tex=tex["mesh_pocket"], use_tex_alpha=True,
                              roughness=0.82, double_sided=True)
    mat_pad = make_pbr_mat("Mat_FoamPad", color_tex=tex["pad_col"], normal_tex=tex["pad_nrm"],
                           normal_strength=1.35, metallic=0.16, roughness=0.52)
    mat_bag_down = make_pbr_mat("Mat_BagDown", color_tex=tex["bag_down_col"], normal_tex=tex["bag_nrm"],
                                normal_strength=1.45, roughness=0.62)
    mat_bag_norm = make_pbr_mat("Mat_BagNormal", color_tex=tex["bag_norm_col"], normal_tex=tex["bag_nrm"],
                                normal_strength=0.85, roughness=0.76)
    mat_bag_mate = make_pbr_mat("Mat_BagMate", color_tex=tex["bag_mate_col"], normal_tex=tex["bag_nrm"],
                                normal_strength=1.45, roughness=0.62)
    mat_liner = make_pbr_mat("Mat_BagLiner", (0.14, 0.16, 0.20, 1.0), roughness=0.84)
    mat_ti = make_pbr_mat("Mat_Titanium", color_tex=tex["titanium_col"], rough_tex=tex["titanium_rough"],
                          metallic=0.88, roughness=0.30)
    mat_steel = make_pbr_mat("Mat_Steel", (0.48, 0.51, 0.55, 1.0), metallic=0.86, roughness=0.32)
    mat_foil = make_pbr_mat("Mat_FoilWindscreen", (0.80, 0.82, 0.84, 1.0), metallic=0.90, roughness=0.26, double_sided=True)
    mat_brass = make_pbr_mat("Mat_Brass", (0.82, 0.62, 0.24, 1.0), metallic=0.90, roughness=0.30)
    mat_fuel = make_pbr_mat("Mat_FuelCan", color_tex=tex["fuel_col"], metallic=0.40, roughness=0.36)
    mat_flame = make_pbr_mat("Mat_BlueFlame", (0.28, 0.72, 1.0, 1.0), emission=(0.26, 0.74, 1.0), emission_strength=16.0)
    mat_lamp_body = make_pbr_mat("Mat_LampBody", (0.15, 0.16, 0.18, 1.0), metallic=0.25, roughness=0.40)
    mat_lamp_bulb = make_pbr_mat("Mat_LampBulb", (1.0, 0.92, 0.76, 1.0), emission=(1.0, 0.78, 0.44), emission_strength=10.0, roughness=0.22)
    mat_strap = make_pbr_mat("Mat_Webbing", (0.10, 0.11, 0.13, 1.0), roughness=0.80)
    mat_cord_orange = make_pbr_mat("Mat_CordOrange", (0.92, 0.34, 0.10, 1.0), roughness=0.65)
    mat_wet = make_pbr_mat("Mat_WetJacket", color_tex=tex["wet_col"], normal_tex=tex["ripstop_nrm"],
                           normal_strength=0.9, roughness=0.26, double_sided=True)
    mat_pack = make_pbr_mat("Mat_Backpack", color_tex=tex["pack_col"], normal_tex=tex["ripstop_nrm"],
                            normal_strength=0.65, roughness=0.72)
    mat_pack_light = make_pbr_mat("Mat_BackpackLight", (0.28, 0.36, 0.42, 1.0), normal_tex=tex["ripstop_nrm"],
                                  normal_strength=0.55, roughness=0.66)
    mat_pack_heavy = make_pbr_mat("Mat_BackpackHeavy", (0.24, 0.27, 0.20, 1.0), normal_tex=tex["ripstop_nrm"],
                                  normal_strength=0.75, roughness=0.78)
    mat_food = make_pbr_mat("Mat_FoodPouch", color_tex=tex["food_col"], metallic=0.22, roughness=0.42)
    mat_sat = make_pbr_mat("Mat_SatPhone", (0.94, 0.34, 0.06, 1.0), roughness=0.45)
    mat_sat_led = make_pbr_mat("Mat_SatLED", (0.20, 0.96, 0.44, 1.0), emission=(0.20, 1.0, 0.48), emission_strength=6.5)
    mat_grip_rubber = make_pbr_mat("Mat_GripRubber", (0.08, 0.09, 0.10, 1.0), roughness=0.82)
    mat_med = make_pbr_mat("Mat_Medkit", color_tex=tex["medkit_col"], normal_tex=tex["ripstop_nrm"],
                           normal_strength=0.55, roughness=0.58)
    mat_repair = make_pbr_mat("Mat_RepairCanvas", color_tex=tex["repair_col"], normal_tex=tex["ripstop_nrm"],
                              normal_strength=0.85, roughness=0.82)
    mat_bottle = make_pbr_mat("Mat_WaterBottle", (0.22, 0.56, 0.74, 1.0), metallic=0.35, roughness=0.28)
    mat_map = make_pbr_mat("Mat_TopoMap", color_tex=tex["map_col"], normal_tex=tex["map_nrm"],
                           normal_strength=0.75, roughness=0.74, double_sided=True)
    mat_journal = make_pbr_mat("Mat_JournalCover", (0.42, 0.28, 0.17, 1.0), roughness=0.76)
    mat_compass = make_pbr_mat("Mat_Compass", (0.14, 0.16, 0.18, 1.0), metallic=0.55, roughness=0.32)
    mat_peg = make_pbr_mat("Mat_PegPouch", (0.78, 0.36, 0.12, 1.0), roughness=0.72)
    mat_rope = make_pbr_mat("Mat_ClimbRope", (0.88, 0.68, 0.14, 1.0), roughness=0.82)
    mat_tear = make_pbr_mat("Mat_TentTear", color_tex=tex["tear_col"], use_tex_alpha=True,
                            roughness=0.55, double_sided=True)

    # 1. 两套帐壳（高山暖橙 & 普通冷蓝）
    alpine_shell = build_tent_shell("Tent_Shell_Alpine", col_export, mat_alpine, mat_floor, mat_pole, mat_pocket, is_alpine=True)
    normal_shell = build_tent_shell("Tent_Shell_Normal", col_export, mat_normal, mat_floor, mat_pole, mat_pocket, is_alpine=False)

    # 2. 门帘与出口
    build_door_curtains(col_export, mat_alpine, mat_steel, mat_cord_orange, y_door=1.08)

    # 3. 玩家左侧防潮垫 & 两套睡袋变体（略向后收，为前部背包/急救包/协作绳留出清爽置物区）
    build_sleeping_pad("Self_SleepingPad", col_export, -0.48, -0.22, mat_pad)
    bag_self_down = build_sleeping_bag("Interact_Bag_Self_Down", col_export, -0.48, -0.22, mat_bag_down, mat_liner, puffy=1.05, yaw=math.radians(-3))
    bag_self_norm = build_sleeping_bag("Interact_Bag_Self_Normal", col_export, -0.48, -0.22, mat_bag_norm, mat_liner, puffy=0.76, yaw=math.radians(-3))

    # 4. 队友右侧睡袋位
    mate_slot = build_teammate_slot(col_export, mat_pad, mat_bag_mate, mat_liner)

    # 5. 门厅炉具、钛锅、气罐
    stove_root, fuel_cans = build_stove_station(col_export, mat_ti, mat_steel, mat_fuel, mat_brass, mat_flame, mat_foil)

    # 6. 顶灯、晾衣绳、三档背包+新道具、地图手记、地钉袋、协作绳、裂口
    build_hanging_lamp(col_export, mat_lamp_body, mat_strap, mat_lamp_bulb)
    wet_clothes = build_wet_clothes(col_export, mat_wet, mat_strap)
    kits = build_backpack_and_kits(
        col_export, mat_pack, mat_pack_light, mat_pack_heavy, mat_strap,
        mat_med, mat_repair, mat_steel, mat_bottle, mat_food, mat_sat, mat_sat_led, mat_grip_rubber,
    )
    build_map_and_journal(col_export, mat_map, mat_journal, mat_compass)
    _, tear_obj, rope_obj = build_pack_peg_and_tear(col_export, mat_peg, mat_tear, mat_rope)

    # 7. 预览布景与灯光
    build_preview_stage(col_preview)

    # 多机位相机
    cam_main = make_camera("Cam_SeatedMain", col_preview, (-0.32, -0.84, 0.72), (0.02, 0.66, 0.28), lens=20.0)
    cam_gear = make_camera("Cam_GearCloseup", col_preview, (-0.06, 0.08, 0.54), (-0.06, 1.06, 0.12), lens=26.0)
    cam_left = make_camera("Cam_LeftCorner", col_preview, (0.34, -0.34, 0.58), (-0.42, 0.56, 0.18), lens=25.0)
    cam_over = make_camera("Cam_CutawayOverview", col_preview, (-1.95, -1.65, 1.55), (0.04, 0.26, 0.30), lens=32.0)

    # 渲染设置
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = args.res_x
    scene.render.resolution_y = args.res_y
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    if hasattr(scene.eevee, "taa_render_samples"):
        scene.eevee.taa_render_samples = args.samples
    if hasattr(scene.eevee, "use_raytracing"):
        scene.eevee.use_raytracing = True
    try:
        scene.view_settings.view_transform = "AgX"
        scene.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        pass
    scene.view_settings.exposure = 0.20

    def set_branch_hidden(obj, hide):
        # 仅切 hide_render（不隐藏 viewport），确保最终 GLB 全量导出所有变体节点
        obj.hide_render = hide
        for ch in obj.children_recursive:
            ch.hide_render = hide

    # 默认状态保存 .blend（展示标准 55L 高山帐）
    set_branch_hidden(normal_shell, True)
    set_branch_hidden(bag_self_norm, True)
    set_branch_hidden(tear_obj, True)
    set_branch_hidden(kits["light"], True)
    set_branch_hidden(kits["heavy"], True)

    if args.blend_out:
        os.makedirs(os.path.dirname(os.path.abspath(args.blend_out)), exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(args.blend_out))
        print("SAVED_BLEND:", args.blend_out)

    # 多角度预览渲染（含轻装极简 vs 重装远征对比图）
    if args.preview_dir:
        os.makedirs(args.preview_dir, exist_ok=True)

        # 图 1：轻装极简对比（<10kg：冷蓝普通帐 + 25L 轻包 + 卫星通信器 + 1 水壶 + 1 干粮，无炉具/重装备/队友）
        set_branch_hidden(alpine_shell, True)
        set_branch_hidden(normal_shell, False)
        set_branch_hidden(bag_self_down, True)
        set_branch_hidden(bag_self_norm, False)
        set_branch_hidden(mate_slot, True)
        set_branch_hidden(stove_root, True)
        for c in fuel_cans:
            set_branch_hidden(c, True)
        set_branch_hidden(kits["light"], False)
        set_branch_hidden(kits["normal"], True)
        set_branch_hidden(kits["heavy"], True)
        set_branch_hidden(kits["bottles"][1], True)
        set_branch_hidden(kits["foods"][1], True)
        set_branch_hidden(kits["foods"][2], True)
        set_branch_hidden(kits["repair"], True)
        set_branch_hidden(kits["grip"], True)
        set_branch_hidden(rope_obj, True)
        set_branch_hidden(wet_clothes, True)
        set_branch_hidden(kits["sat"], False)
        set_branch_hidden(tear_obj, True)
        for obj in bpy.data.objects:
            if obj.name.startswith("DoorCurtain_"):
                obj.data.materials[0] = mat_normal
        if "Light_WarmBounce" in bpy.data.lights:
            bpy.data.lights["Light_WarmBounce"].color = (0.55, 0.76, 0.92)
        if "Light_StoveFlame" in bpy.data.lights:
            bpy.data.lights["Light_StoveFlame"].energy = 0.0
        scene.camera = cam_main
        scene.render.filepath = os.path.join(args.preview_dir, "06_compare_ultralight.png")
        bpy.ops.render.render(write_still=True)

        # 图 2：重装远征对比（>20kg：暖橙高山帐 + 75L 满载大包 + 4 气罐沸水炉 + 3 干粮 + 2 水壶 + 冰爪 + 协作绳 + 卫星通信器 + 同帐队友）
        set_branch_hidden(alpine_shell, False)
        set_branch_hidden(normal_shell, True)
        set_branch_hidden(bag_self_down, False)
        set_branch_hidden(bag_self_norm, True)
        set_branch_hidden(mate_slot, False)
        set_branch_hidden(stove_root, False)
        for c in fuel_cans:
            set_branch_hidden(c, False)
        set_branch_hidden(kits["light"], True)
        set_branch_hidden(kits["normal"], True)
        set_branch_hidden(kits["heavy"], False)
        set_branch_hidden(kits["bottles"][1], False)
        set_branch_hidden(kits["foods"][1], False)
        set_branch_hidden(kits["foods"][2], False)
        set_branch_hidden(kits["repair"], False)
        set_branch_hidden(kits["grip"], False)
        set_branch_hidden(rope_obj, False)
        set_branch_hidden(wet_clothes, False)
        set_branch_hidden(kits["sat"], False)
        for obj in bpy.data.objects:
            if obj.name.startswith("DoorCurtain_"):
                obj.data.materials[0] = mat_alpine
        if "Light_WarmBounce" in bpy.data.lights:
            bpy.data.lights["Light_WarmBounce"].color = (1.0, 0.64, 0.34)
        if "Light_StoveFlame" in bpy.data.lights:
            bpy.data.lights["Light_StoveFlame"].energy = 12.0
        scene.camera = cam_main
        scene.render.filepath = os.path.join(args.preview_dir, "07_compare_heavy.png")
        bpy.ops.render.render(write_still=True)

    # 导出干净完整的 GLB（取消所有隐藏并刷新视图层，确保普通帐/高山帐/两套睡袋/裂口全量导出）
    if args.glb_out:
        os.makedirs(os.path.dirname(os.path.abspath(args.glb_out)), exist_ok=True)
        for obj in col_export.all_objects:
            obj.hide_viewport = False
            obj.hide_render = False
            obj.hide_set(False)
        bpy.context.view_layer.update()
        bpy.ops.object.select_all(action="DESELECT")
        exported_count = 0
        for obj in col_export.all_objects:
            obj.select_set(True)
            exported_count += 1
        bpy.ops.export_scene.gltf(
            filepath=os.path.abspath(args.glb_out),
            export_format="GLB",
            use_selection=True,
            export_yup=True,
            export_materials="EXPORT",
            export_image_format="WEBP",
            export_image_quality=84,
            export_lights=False,
        )
        size_kb = os.path.getsize(args.glb_out) / 1024.0
        print(f"EXPORTED_GLB: {args.glb_out} ({size_kb:.1f} KB, {exported_count} objects)")


if __name__ == "__main__":
    main()
