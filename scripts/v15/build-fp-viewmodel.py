#!/usr/bin/env python3
"""
《鳌太线 · 归途》Blender 5.x 第一人称高精度近景 Viewmodel 建模与 GLB 导出脚本
------------------------------------------------------------------------------
专供 20~45 cm 贴脸第一人称视角（室外 1P 徒步持杖 + 帐内 1P 交互演出），
与远景多人角色 hiker-character.glb 解耦，不拖累同屏性能。

导出节点契约（导出 export_yup=True -> Three.js Y-up）：
  FP_Viewmodel_Root
   ├─ FP_Forearm_L          # 左前臂冲锋衣(褶皱/压胶缝/魔术贴袖带) + 户外海拔腕表 + 3节分指防风手套
   ├─ FP_Forearm_R          # 右前臂冲锋衣 + 魔术贴袖带 + 3节分指防风手套
   ├─ FP_Grip / FP_Watch   # 持物手与左腕表，共用握心原点
   ├─ FP_Pole              # 登山杖，握持中心位于原点
   ├─ FP_MapHand            # 夹图手套，以纸边为原点
   ├─ FP_Prop_Map           # 四折真实立体褶皱秦岭等高线地形图（1024px 高精贴图）
   ├─ FP_Prop_Bottle        # 细腰运动壶与饮水嘴
   ├─ FP_Prop_Food          # 压边褶皱铝箔高能压缩干粮袋（撕口露燕麦能量棒）
   ├─ FP_Prop_Mug           # 拉丝钛杯（卷口/双折叠丝柄/热茶液面）
   ├─ FP_Prop_Lighter       # 防风高山打火机（防风金属罩/打火轮/按键）
   │   └─ FP_Prop_LighterFlame  # 独立跃动火苗子节点
   ├─ FP_Prop_SatPhone      # 户外卫星通信器（高可见橙防撞壳/背光OLED屏/螺旋天线/挂扣）
   ├─ FP_Prop_Bandage       # 立体无菌绷带卷（螺旋边缘/微翘散尾/红十字贴）
   └─ FP_Prop_Tape          # 银灰编织大力胶带卷（内纸芯/微翘胶头）

坐标系说明：
  - FP_Forearm_L / FP_Forearm_R 与 hiker-character.glb 的 Mesh_Forearm_L/R 完全同向同尺度：
    原点在肘部，手臂沿 Blender -Z（Three.js -Y）向下伸展，手背朝 +X/-X 外侧，手掌向内微曲，
    挂点在掌心约 Blender (0, -0.055, -0.37) -> Three.js (0, -0.37, +0.055)。
  - 水和食物以握心为原点，地图以纸面中心为原点，夹图手原点为纸边接触点。

用法示例：
  /opt/homebrew/bin/blender -b --python scripts/v15/build-fp-viewmodel.py -- \\
      --out-dir /tmp/fp_preview --export-glb public/art/fp-viewmodel.glb
"""

import argparse
import math
import os
import tempfile
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mesh_shading import bake_occlusion


import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector


def parse_args():
    import sys
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument("--out-dir", default="", help="预览图输出目录")
    p.add_argument("--export-glb", default="", help="导出 GLB 路径")
    p.add_argument("--skip-renders", action="store_true", help="跳过预览图渲染")
    p.add_argument("--samples", type=int, default=40, help="EEVEE 采样数")
    return p.parse_args(argv)


# ---------------------------------------------------------------------------
# 通用几何辅助
# ---------------------------------------------------------------------------
def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def set_smooth(obj, smooth=True):
    if obj.type != "MESH":
        return
    mesh = obj.data
    vals = [smooth] * len(mesh.polygons)
    if vals:
        mesh.polygons.foreach_set("use_smooth", vals)
    mesh.update()


def signed_pow(v, p):
    return math.copysign(abs(v) ** p, v)


def make_empty(name, loc=(0, 0, 0), parent=None):
    emp = bpy.data.objects.new(name, None)
    emp.location = Vector(loc)
    bpy.context.scene.collection.objects.link(emp)
    if parent is not None:
        emp.parent = parent
    return emp


def create_mesh_obj(name, bm, mat=None, mat_list=None, parent=None, loc=(0, 0, 0), rot=(0, 0, 0)):
    mesh = bpy.data.meshes.new(name)
    if mat_list is not None:
        for m in mat_list:
            mesh.materials.append(m)
    elif mat is not None:
        mesh.materials.append(mat)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = Vector(loc)
    obj.rotation_euler = Euler(rot, "XYZ")
    bpy.context.scene.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    set_smooth(obj, True)
    return obj


def bm_add_loft(
    bm,
    rings,
    segs=32,
    exp_xy=0.88,
    cap_bottom=True,
    cap_top=True,
    mat_idx=0,
    wrinkle_fn=None,
    uv_scale=(1.0, 1.0),
    ring_mat_fn=None,
):
    uv_layer = bm.loops.layers.uv.verify()
    ring_verts = []
    n_rings = len(rings)
    for j, r in enumerate(rings):
        z, rx, ry = r[0], r[1], r[2]
        cx = r[3] if len(r) > 3 else 0.0
        cy = r[4] if len(r) > 4 else 0.0
        t = j / max(1, n_rings - 1)
        row = []
        for i in range(segs):
            ang = 2.0 * math.pi * i / segs
            sx = signed_pow(math.sin(ang), exp_xy)
            sy = -signed_pow(math.cos(ang), exp_xy)
            w = 1.0 + (wrinkle_fn(ang, t, z) if wrinkle_fn else 0.0)
            v = bm.verts.new((cx + rx * sx * w, cy + ry * sy * w, z))
            row.append(v)
        ring_verts.append(row)

    z0, z1 = rings[0][0], rings[-1][0]
    zh = max(1e-4, abs(z1 - z0))
    for j in range(n_rings - 1):
        zm = 0.5 * (rings[j][0] + rings[j + 1][0])
        v0 = (rings[j][0] - z0) / zh * uv_scale[1]
        v1 = (rings[j + 1][0] - z0) / zh * uv_scale[1]
        fmat = ring_mat_fn(j, zm) if ring_mat_fn else mat_idx
        for i in range(segs):
            ni = (i + 1) % segs
            u0 = i / segs * uv_scale[0]
            u1 = (i + 1) / segs * uv_scale[0]
            a, b, c, d = ring_verts[j][i], ring_verts[j][ni], ring_verts[j + 1][ni], ring_verts[j + 1][i]
            try:
                f = bm.faces.new((a, b, c, d))
                f.material_index = fmat
                f.smooth = True
                for lp, uv in zip(f.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
                    lp[uv_layer].uv = uv
            except ValueError:
                pass

    if cap_bottom and len(ring_verts[0]) >= 3:
        center = sum((v.co for v in ring_verts[0]), Vector()) / len(ring_verts[0])
        vc = bm.verts.new(center)
        cmat = ring_mat_fn(0, rings[0][0]) if ring_mat_fn else mat_idx
        for i in range(segs):
            ni = (i + 1) % segs
            try:
                f = bm.faces.new((ring_verts[0][ni], ring_verts[0][i], vc))
                f.material_index = cmat
                f.smooth = True
            except ValueError:
                pass

    if cap_top and len(ring_verts[-1]) >= 3:
        center = sum((v.co for v in ring_verts[-1]), Vector()) / len(ring_verts[-1])
        vc = bm.verts.new(center)
        cmat = ring_mat_fn(n_rings - 2, rings[-1][0]) if ring_mat_fn else mat_idx
        for i in range(segs):
            ni = (i + 1) % segs
            try:
                f = bm.faces.new((ring_verts[-1][i], ring_verts[-1][ni], vc))
                f.material_index = cmat
                f.smooth = True
            except ValueError:
                pass

    return ring_verts


def bm_add_tube(bm, pts, radii, segs=14, mat_idx=0, cap=True, uv_scale=(1.0, 1.0)):
    """沿 3D 路径生成可变半径光滑圆管（支持每节点独立半径或单值/椭圆元组）。"""
    uv_layer = bm.loops.layers.uv.verify()
    vecs = [Vector(p) for p in pts]
    n = len(vecs)
    if n < 2:
        return

    def rad_at(k):
        if isinstance(radii, (list, tuple)) and len(radii) == n and not (
            len(radii) == 2 and n != 2 and isinstance(radii[0], (int, float))
        ):
            r = radii[k]
            return r if isinstance(r, tuple) else (r, r)
        if isinstance(radii, tuple) and len(radii) == 2:
            return radii
        return (radii, radii)

    rings = []
    prev_n = None
    for k, p in enumerate(vecs):
        if k == 0:
            t = (vecs[1] - vecs[0]).normalized()
        elif k == n - 1:
            t = (vecs[-1] - vecs[-2]).normalized()
        else:
            t = (vecs[k + 1] - vecs[k - 1]).normalized()
        if t.length < 1e-6:
            t = Vector((0, 0, 1))
        if prev_n is None:
            ref = Vector((1, 0, 0)) if abs(t.x) < 0.85 else Vector((0, 1, 0))
            n1 = t.cross(ref).normalized()
        else:
            n1 = (prev_n - t * prev_n.dot(t))
            if n1.length < 1e-5:
                ref = Vector((1, 0, 0)) if abs(t.x) < 0.85 else Vector((0, 1, 0))
                n1 = t.cross(ref).normalized()
            else:
                n1.normalize()
        n2 = t.cross(n1).normalized()
        prev_n = n1
        rx, ry = rad_at(k)
        row = []
        for i in range(segs):
            ang = 2.0 * math.pi * i / segs
            co = p + n1 * (math.cos(ang) * rx) + n2 * (math.sin(ang) * ry)
            row.append(bm.verts.new(co))
        rings.append(row)

    for j in range(n - 1):
        v0 = j / max(1, n - 1) * uv_scale[1]
        v1 = (j + 1) / max(1, n - 1) * uv_scale[1]
        for i in range(segs):
            ni = (i + 1) % segs
            u0 = i / segs * uv_scale[0]
            u1 = (i + 1) / segs * uv_scale[0]
            try:
                f = bm.faces.new((rings[j][i], rings[j][ni], rings[j + 1][ni], rings[j + 1][i]))
                f.material_index = mat_idx
                f.smooth = True
                for lp, uv in zip(f.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
                    lp[uv_layer].uv = uv
            except ValueError:
                pass

    if cap:
        for idx, rev in ((0, True), (-1, False)):
            vc = bm.verts.new(vecs[idx])
            for i in range(segs):
                ni = (i + 1) % segs
                verts = (rings[idx][ni], rings[idx][i], vc) if rev else (rings[idx][i], rings[idx][ni], vc)
                try:
                    f = bm.faces.new(verts)
                    f.material_index = mat_idx
                    f.smooth = True
                except ValueError:
                    pass


def bm_add_rounded_box(bm, size, center=(0, 0, 0), rot=(0, 0, 0), bevel=0.006, segs=3, mat_idx=0):
    uv_layer = bm.loops.layers.uv.verify()
    sx, sy, sz = size
    tmp = bmesh.new()
    bmesh.ops.create_cube(tmp, size=1.0)
    bmesh.ops.scale(tmp, vec=(sx, sy, sz), verts=tmp.verts)
    if bevel > 0.0:
        b = min(bevel, min(sx, sy, sz) * 0.44)
        bmesh.ops.bevel(
            tmp,
            geom=list(tmp.edges),
            offset=b,
            segments=segs,
            affect="EDGES",
            clamp_overlap=True,
        )
    rot_m = Euler(rot, "XYZ").to_matrix().to_4x4()
    trans_m = Matrix.Translation(Vector(center))
    mat = trans_m @ rot_m
    tmp.verts.index_update()
    vmap = {}
    for v in tmp.verts:
        vmap[v.index] = bm.verts.new(mat @ v.co)
    for f in tmp.faces:
        try:
            nf = bm.faces.new([vmap[v.index] for v in f.verts])
            nf.material_index = mat_idx
            nf.smooth = True
            for lp in nf.loops:
                co = lp.vert.co
                lp[uv_layer].uv = ((co.x + co.y) * 4.0, (co.z + co.y) * 4.0)
        except ValueError:
            pass
    tmp.free()


def bm_add_cylinder(bm, rb, rt, height, center=(0, 0, 0), rot=(0, 0, 0), segs=24, mat_idx=0, cap=True, uv_scale=(1.0, 1.0)):
    uv_layer = bm.loops.layers.uv.verify()
    tmp = bmesh.new()
    bmesh.ops.create_cone(
        tmp,
        cap_ends=cap,
        cap_tris=False,
        segments=segs,
        radius1=rb,
        radius2=rt,
        depth=height,
    )
    mat = Matrix.Translation(Vector(center)) @ Euler(rot, "XYZ").to_matrix().to_4x4()
    tmp.verts.index_update()
    vmap = {}
    for v in tmp.verts:
        vmap[v.index] = bm.verts.new(mat @ v.co)
    for f in tmp.faces:
        try:
            nf = bm.faces.new([vmap[v.index] for v in f.verts])
            nf.material_index = mat_idx
            nf.smooth = True
            for lp, ov in zip(nf.loops, f.verts):
                ang = math.atan2(ov.co.y, ov.co.x) / (2.0 * math.pi) + 0.5
                vz = (ov.co.z / max(1e-4, height) + 0.5)
                lp[uv_layer].uv = (ang * uv_scale[0], vz * uv_scale[1])
        except ValueError:
            pass
    tmp.free()


def bm_add_ellipsoid(bm, radii, center=(0, 0, 0), rot=(0, 0, 0), u_segs=18, v_segs=12, mat_idx=0):
    uv_layer = bm.loops.layers.uv.verify()
    tmp = bmesh.new()
    bmesh.ops.create_uvsphere(tmp, u_segments=u_segs, v_segments=v_segs, radius=1.0)
    bmesh.ops.scale(tmp, vec=radii, verts=tmp.verts)
    mat = Matrix.Translation(Vector(center)) @ Euler(rot, "XYZ").to_matrix().to_4x4()
    tmp.verts.index_update()
    vmap = {}
    for v in tmp.verts:
        vmap[v.index] = bm.verts.new(mat @ v.co)
    for f in tmp.faces:
        try:
            nf = bm.faces.new([vmap[v.index] for v in f.verts])
            nf.material_index = mat_idx
            nf.smooth = True
            for lp, ov in zip(nf.loops, f.verts):
                lp[uv_layer].uv = (ov.co.x * 3.0 + 0.5, ov.co.z * 3.0 + 0.5)
        except ValueError:
            pass
    tmp.free()


# ---------------------------------------------------------------------------
# 高精近景 PBR 纹理生成（全程序化 + PIL 清晰文字/表盘/地形图，打包 WEBP）
# ---------------------------------------------------------------------------
def save_and_pack_image(name, rgba, colorspace="sRGB", tmp_dir=""):
    h, w, _ = rgba.shape
    img = bpy.data.images.new(name, width=w, height=h, alpha=True, float_buffer=False)
    img.colorspace_settings.name = colorspace
    img.pixels.foreach_set(np.flipud(rgba).ravel().astype(np.float32))
    if tmp_dir:
        out = os.path.join(tmp_dir, f"{name}.png")
        img.filepath_raw = out
        img.file_format = "PNG"
        img.save()
        img.pack()
    else:
        img.pack()
    return img


def height_to_normal(height_map, strength=2.2):
    gx = (np.roll(height_map, -1, axis=1) - np.roll(height_map, 1, axis=1)) * 0.5 * strength
    gy = (np.roll(height_map, -1, axis=0) - np.roll(height_map, 1, axis=0)) * 0.5 * strength
    nx, ny = -gx, -gy
    nz = np.ones_like(height_map)
    ln = np.sqrt(nx * nx + ny * ny + nz * nz) + 1e-8
    out = np.ones((*height_map.shape, 4), dtype=np.float32)
    out[..., 0] = nx / ln * 0.5 + 0.5
    out[..., 1] = ny / ln * 0.5 + 0.5
    out[..., 2] = nz / ln * 0.5 + 0.5
    return out


def generate_textures(tmp_dir):
    tex = {}
    rng = np.random.default_rng(20261227)

    # 1) 512px 3L Gore-Tex 微格防撕裂冲锋衣面料（高精近景织纹 + 柔和微褶）
    N = 512
    yy, xx = np.mgrid[0:N, 0:N].astype(np.float32)
    # 细密微格 Ripstop + 细斜纹（近看像真实专业户外硬壳，不发塑料感）
    gx = np.exp(-(((xx % 12.0) - 6.0) / 0.85) ** 2)
    gy = np.exp(-(((yy % 12.0) - 6.0) / 0.85) ** 2)
    ripstop = np.maximum(gx, gy)
    twill = 0.5 + 0.5 * np.sin((xx + yy) * (2 * math.pi / 3.0))
    fold = (
        0.5
        + 0.22 * np.sin(xx * 2 * math.pi / N * 2.0 + np.sin(yy * 2 * math.pi / N * 3.0) * 1.1)
        + 0.16 * np.cos(yy * 2 * math.pi / N * 4.0 + np.sin(xx * 2 * math.pi / N * 2.0) * 0.8)
    )
    fine = rng.normal(0.0, 0.025, (N, N)).astype(np.float32)
    shell_h = np.clip(0.46 + 0.16 * ripstop + 0.06 * twill + 0.22 * fold + fine, 0.0, 1.0)
    shell_alb = np.ones((N, N, 4), dtype=np.float32)
    val = np.clip(0.90 + 0.045 * ripstop + 0.04 * (fold - 0.5) + fine * 0.35, 0.78, 0.99)
    shell_alb[..., :3] = val[..., None]
    shell_rgh = np.ones((N, N, 4), dtype=np.float32)
    rv = np.clip(0.54 - 0.08 * ripstop + 0.10 * (1.0 - fold) + fine * 0.45, 0.36, 0.78)
    shell_rgh[..., :3] = rv[..., None]
    tex["shell_alb"] = save_and_pack_image("Tex_FP_Shell_Alb", shell_alb, "sRGB", tmp_dir)
    tex["shell_nrm"] = save_and_pack_image("Tex_FP_Shell_Nrm", height_to_normal(shell_h, 1.45), "Non-Color", tmp_dir)
    tex["shell_rgh"] = save_and_pack_image("Tex_FP_Shell_Rgh", shell_rgh, "Non-Color", tmp_dir)

    # 2) 512px Cordura 1000D 高精编织法线（护袖/手套背/织带）
    cy, cx = np.mgrid[0:N, 0:N].astype(np.float32)
    weave = 0.5 + 0.24 * np.sin(cx * 2 * math.pi / 4.0) * np.cos(cy * 2 * math.pi / 4.0)
    weave += 0.20 * np.sin((cx + 2.0) * 2 * math.pi / 4.0) * np.sin((cy + 2.0) * 2 * math.pi / 4.0)
    noise_c = rng.normal(0.0, 0.055, (N, N)).astype(np.float32)
    cord_h = np.clip(weave + noise_c, 0.0, 1.0)
    tex["cordura_nrm"] = save_and_pack_image("Tex_FP_Cordura_Nrm", height_to_normal(cord_h, 2.9), "Non-Color", tmp_dir)

    # 3) 256px 防风手套掌心防滑硅胶菱格 + 山羊皮纹理
    M = 256
    py, px = np.mgrid[0:M, 0:M].astype(np.float32)
    d1 = np.abs(np.sin((px + py) * math.pi / 14.0))
    d2 = np.abs(np.sin((px - py) * math.pi / 14.0))
    grip_dot = (np.minimum(d1, d2) > 0.58).astype(np.float32)
    grain = rng.normal(0.0, 0.08, (M, M)).astype(np.float32)
    grain = (grain + np.roll(grain, 1, 0) + np.roll(grain, -1, 0) + np.roll(grain, 1, 1) + np.roll(grain, -1, 1)) / 5.0
    palm_h = np.clip(0.35 + 0.42 * grip_dot + grain * 1.4, 0.0, 1.0)
    palm_alb = np.ones((M, M, 4), dtype=np.float32)
    pv = np.clip(0.14 + 0.035 * grip_dot + grain * 0.06, 0.07, 0.26)
    palm_alb[..., 0] = pv * 0.96
    palm_alb[..., 1] = pv * 1.00
    palm_alb[..., 2] = pv * 1.08
    tex["palm_alb"] = save_and_pack_image("Tex_FP_Palm_Alb", palm_alb, "sRGB", tmp_dir)
    tex["palm_nrm"] = save_and_pack_image("Tex_FP_Palm_Nrm", height_to_normal(palm_h, 2.6), "Non-Color", tmp_dir)

    # 4) 256px 天然软木握把纹理（登山杖握把）
    cork_n = rng.normal(0.0, 0.14, (M, M)).astype(np.float32)
    for _ in range(2):
        cork_n = (cork_n + np.roll(cork_n, 1, 0) + np.roll(cork_n, -1, 0) + np.roll(cork_n, 1, 1) + np.roll(cork_n, -1, 1)) / 5.0
    pores = (rng.random((M, M)) > 0.93).astype(np.float32)
    cork_h = np.clip(0.55 + cork_n * 1.6 - pores * 0.35, 0.0, 1.0)
    cork_alb = np.ones((M, M, 4), dtype=np.float32)
    cork_alb[..., 0] = np.clip(0.56 + cork_n * 0.35 - pores * 0.18, 0.25, 0.72)
    cork_alb[..., 1] = np.clip(0.39 + cork_n * 0.26 - pores * 0.14, 0.16, 0.54)
    cork_alb[..., 2] = np.clip(0.23 + cork_n * 0.16 - pores * 0.09, 0.09, 0.34)
    tex["cork_alb"] = save_and_pack_image("Tex_FP_Cork_Alb", cork_alb, "sRGB", tmp_dir)
    tex["cork_nrm"] = save_and_pack_image("Tex_FP_Cork_Nrm", height_to_normal(cork_h, 2.4), "Non-Color", tmp_dir)

    # 5) 256px 碳纤维斜纹编织（三节登山杖上段）
    cf = 0.5 + 0.35 * np.sin((px + py) * math.pi / 4.0) * np.cos((px - py) * math.pi / 8.0)
    cf_alb = np.ones((M, M, 4), dtype=np.float32)
    cv = np.clip(0.08 + 0.055 * cf, 0.04, 0.16)
    cf_alb[..., :3] = cv[..., None]
    tex["carbon_alb"] = save_and_pack_image("Tex_FP_Carbon_Alb", cf_alb, "sRGB", tmp_dir)
    tex["carbon_nrm"] = save_and_pack_image("Tex_FP_Carbon_Nrm", height_to_normal(cf, 1.8), "Non-Color", tmp_dir)

    # 6) 256px 户外海拔气压腕表表盘（高反差背光表盘：指针+刻度+气压弧+数字读数）
    W = 256
    wy, wx = np.mgrid[0:W, 0:W].astype(np.float32)
    ux = (wx - W * 0.5) / (W * 0.5)
    uy = (wy - W * 0.5) / (W * 0.5)
    rr = np.sqrt(ux * ux + uy * uy)
    ang = np.arctan2(uy, ux)
    watch = np.ones((W, W, 4), dtype=np.float32)
    # 深墨绿黑反射液晶底
    watch[..., 0] = 0.035 + 0.015 * np.clip(1.0 - rr, 0, 1)
    watch[..., 1] = 0.065 + 0.030 * np.clip(1.0 - rr, 0, 1)
    watch[..., 2] = 0.055 + 0.025 * np.clip(1.0 - rr, 0, 1)
    # 外圈 60 分刻度 + 12 大刻度
    tick_ring = (rr > 0.78) & (rr < 0.90)
    maj_tick = (np.abs(np.sin(ang * 6.0)) < 0.075) & tick_ring
    min_tick = (np.abs(np.sin(ang * 30.0)) < 0.14) & (rr > 0.83) & (rr < 0.90)
    north_mark = (rr > 0.72) & (rr < 0.92) & (uy < -0.5) & (np.abs(ux) < 0.075)
    # 内圈气压弧线（翠绿背光）
    arc_ring = (rr > 0.58) & (rr < 0.65) & (uy < 0.25)
    # 模拟数码块（中部海拔条 + 下部时间条）
    bar1 = (np.abs(ux) < 0.42) & (uy > -0.14) & (uy < 0.06) & (((wx.astype(int) // 10) % 2 == 0) | (np.abs(uy + 0.04) < 0.025))
    bar2 = (np.abs(ux) < 0.28) & (uy > 0.16) & (uy < 0.30) & (((wx.astype(int) // 8) % 2 == 0))
    watch[min_tick, :3] = (0.35, 0.55, 0.48)
    watch[maj_tick, :3] = (0.72, 0.92, 0.78)
    watch[north_mark, :3] = (0.95, 0.32, 0.18)
    watch[arc_ring, :3] = (0.24, 0.78, 0.56)
    watch[bar1, :3] = (0.68, 0.96, 0.78)
    watch[bar2, :3] = (0.48, 0.82, 0.68)
    tex["watch_alb"] = save_and_pack_image("Tex_FP_Watch_Alb", watch, "sRGB", tmp_dir)

    # 7) 1024x768 秦岭鳌太等高线折叠地形图（纸纤维 + 折痕暗线 + 多峰等高线 + 主脊红线 + 指北针）
    MW, MH = 1024, 768
    my, mx = np.mgrid[0:MH, 0:MW].astype(np.float32)
    u = mx / MW
    v = my / MH
    paper_noise = rng.normal(0.0, 0.018, (MH, MW)).astype(np.float32)
    # 模拟秦岭主脊双峰（拔仙台 & 药王庙山脊）高程场
    h_field = (
        1.05 * np.exp(-(((u - 0.66) / 0.24) ** 2 + ((v - 0.36) / 0.26) ** 2))
        + 0.78 * np.exp(-(((u - 0.30) / 0.22) ** 2 + ((v - 0.62) / 0.24) ** 2))
        + 0.45 * np.exp(-(((u - 0.48) / 0.18) ** 2 + ((v - 0.48) / 0.15) ** 2))
        + 0.14 * np.sin(u * 14.0 + v * 6.0) * np.cos(v * 11.0 - u * 5.0)
    )
    # 浅暖羊皮地图底色 + 海拔晕渲
    map_alb = np.ones((MH, MW, 4), dtype=np.float32)
    map_alb[..., 0] = np.clip(0.87 - 0.08 * h_field + paper_noise, 0.68, 0.94)
    map_alb[..., 1] = np.clip(0.83 - 0.06 * h_field + paper_noise, 0.65, 0.91)
    map_alb[..., 2] = np.clip(0.72 - 0.10 * h_field + paper_noise, 0.52, 0.84)
    # 等高线（主计曲线粗深棕 + 首曲线细棕）
    c_fine = np.abs(np.sin(h_field * 24.0 * math.pi)) < 0.075
    c_major = np.abs(np.sin(h_field * 6.0 * math.pi)) < 0.055
    map_alb[c_fine, :3] *= np.array([0.84, 0.76, 0.66], dtype=np.float32)
    map_alb[c_major, :3] = np.array([0.46, 0.33, 0.22], dtype=np.float32)
    # 经纬网格线（淡蓝灰）
    grid_m = (np.abs((u * 8.0) % 1.0 - 0.5) > 0.493) | (np.abs((v * 6.0) % 1.0 - 0.5) > 0.492)
    map_alb[grid_m, :3] = map_alb[grid_m, :3] * 0.82 + np.array([0.10, 0.15, 0.18], dtype=np.float32)
    # 蓝河谷溪流
    river_y = 0.78 - 0.16 * np.sin(u * 4.5 + 0.4) - 0.12 * u
    river = np.abs(v - river_y) < 0.0045
    map_alb[river, :3] = (0.28, 0.52, 0.68)
    # 红色鳌太主脊穿越线（虚实清晰）
    route_y = 0.74 - 0.44 * u + 0.075 * np.sin(u * 2.0 * math.pi * 1.15)
    route_dist = np.abs(v - route_y)
    dash = ((u * 38.0).astype(int) % 2) == 0
    route_line = (route_dist < 0.0055) & (u > 0.07) & (u < 0.93) & (dash | (route_dist < 0.0022))
    map_alb[route_line, :3] = (0.78, 0.16, 0.12)
    # 营地标点（红圈白心）
    for pu, pv in ((0.14, 0.69), (0.31, 0.63), (0.50, 0.49), (0.68, 0.36), (0.85, 0.31)):
        dd = np.sqrt((u - pu) ** 2 + ((v - pv) * (MH / MW)) ** 2)
        map_alb[(dd < 0.014) & (dd > 0.007), :3] = (0.76, 0.15, 0.11)
        map_alb[dd <= 0.007, :3] = (0.96, 0.93, 0.85)
    # 外框双细边线
    border = (
        ((u > 0.03) & (u < 0.97) & ((np.abs(v - 0.04) < 0.003) | (np.abs(v - 0.96) < 0.003)))
        | ((v > 0.04) & (v < 0.96) & ((np.abs(u - 0.03) < 0.0025) | (np.abs(u - 0.97) < 0.0025)))
    )
    map_alb[border, :3] = (0.24, 0.20, 0.16)
    # 竖向四折折痕磨损亮暗线 + 法线
    crease = (
        np.exp(-((u - 0.25) / 0.007) ** 2)
        + np.exp(-((u - 0.50) / 0.007) ** 2)
        + np.exp(-((u - 0.75) / 0.007) ** 2)
        + 0.7 * np.exp(-((v - 0.50) / 0.008) ** 2)
    )
    map_alb[..., :3] = np.clip(map_alb[..., :3] * (1.0 - 0.11 * crease[..., None]), 0.0, 1.0)
    map_h = np.clip(0.5 + paper_noise * 3.5 - 0.35 * crease, 0.0, 1.0)
    tex["map_alb"] = save_and_pack_image("Tex_FP_Map_Alb", map_alb, "sRGB", tmp_dir)
    tex["map_nrm"] = save_and_pack_image("Tex_FP_Map_Nrm", height_to_normal(map_h, 1.4), "Non-Color", tmp_dir)

    # 8) 256px 铝箔高能干粮包装纹理
    fy, fx = np.mgrid[0:M, 0:M].astype(np.float32)
    fu, fv = fx / M, fy / M
    foil_crinkle = (
        0.5
        + 0.25 * np.sin(fu * 22.0 + np.cos(fv * 16.0) * 1.4)
        + 0.15 * np.cos(fv * 28.0 - fu * 9.0)
        + rng.normal(0.0, 0.04, (M, M)).astype(np.float32)
    )
    food_alb = np.ones((M, M, 4), dtype=np.float32)
    # 哑光户外砖红 + 顶部米金警示条
    food_alb[..., 0] = np.where((fv > 0.64) & (fv < 0.78), 0.86, 0.66)
    food_alb[..., 1] = np.where((fv > 0.64) & (fv < 0.78), 0.68, 0.22)
    food_alb[..., 2] = np.where((fv > 0.64) & (fv < 0.78), 0.28, 0.14)
    # 底部深炭色营养信息栏
    dark_band = (fv > 0.12) & (fv < 0.30) & (fu > 0.14) & (fu < 0.86)
    food_alb[dark_band, :3] = (0.14, 0.16, 0.18)
    tex["food_alb"] = save_and_pack_image("Tex_FP_Food_Alb", food_alb, "sRGB", tmp_dir)
    tex["food_nrm"] = save_and_pack_image("Tex_FP_Food_Nrm", height_to_normal(np.clip(foil_crinkle, 0, 1), 2.1), "Non-Color", tmp_dir)

    return tex


# ---------------------------------------------------------------------------
# PBR 材质库
# ---------------------------------------------------------------------------
def build_materials(tex, preview_shell_color=(0.86, 0.26, 0.11)):
    mats = {}

    def make_mat(name, base_color, rough=0.60, metal=0.0, alb_tex=None, nrm_tex=None, rgh_tex=None,
                 nrm_str=0.8, uv_scale=1.0, coat=0.0, emit_color=None, emit_str=0.0):
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        nt = m.node_tree
        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

        bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
        bsdf.inputs["Roughness"].default_value = rough
        bsdf.inputs["Metallic"].default_value = metal
        if "Coat Weight" in bsdf.inputs:
            bsdf.inputs["Coat Weight"].default_value = coat
        if emit_color is not None and "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*emit_color, 1.0)
            bsdf.inputs["Emission Strength"].default_value = emit_str

        mapping = None
        if alb_tex or nrm_tex or rgh_tex:
            tc = nt.nodes.new("ShaderNodeTexCoord")
            mapping = nt.nodes.new("ShaderNodeMapping")
            mapping.inputs["Scale"].default_value = (uv_scale, uv_scale, 1.0)
            nt.links.new(tc.outputs["UV"], mapping.inputs["Vector"])

        if alb_tex is not None:
            ti = nt.nodes.new("ShaderNodeTexImage")
            ti.image = alb_tex
            nt.links.new(mapping.outputs["Vector"], ti.inputs["Vector"])
            if name == "Mat_Shell_Tint":
                mix = nt.nodes.new("ShaderNodeMix")
                mix.data_type = "RGBA"
                mix.blend_type = "MULTIPLY"
                mix.inputs["Factor"].default_value = 1.0
                mix.inputs["B"].default_value = (*base_color, 1.0)
                mix.name = "ShellTintMultiply"
                nt.links.new(ti.outputs["Color"], mix.inputs["A"])
                nt.links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])
            else:
                nt.links.new(ti.outputs["Color"], bsdf.inputs["Base Color"])

        if rgh_tex is not None:
            tr = nt.nodes.new("ShaderNodeTexImage")
            tr.image = rgh_tex
            nt.links.new(mapping.outputs["Vector"], tr.inputs["Vector"])
            nt.links.new(tr.outputs["Color"], bsdf.inputs["Roughness"])

        if nrm_tex is not None:
            tn = nt.nodes.new("ShaderNodeTexImage")
            tn.image = nrm_tex
            nt.links.new(mapping.outputs["Vector"], tn.inputs["Vector"])
            nm = nt.nodes.new("ShaderNodeNormalMap")
            nm.inputs["Strength"].default_value = nrm_str
            nt.links.new(tn.outputs["Color"], nm.inputs["Color"])
            nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])

        mats[name] = m
        return m

    make_mat("Mat_Shell_Tint", preview_shell_color, rough=0.54, metal=0.02,
             alb_tex=tex["shell_alb"], nrm_tex=tex["shell_nrm"], rgh_tex=tex["shell_rgh"], nrm_str=0.80, uv_scale=3.4)
    make_mat("Mat_Cordura_Dark", (0.068, 0.084, 0.106), rough=0.70, metal=0.03,
             nrm_tex=tex["cordura_nrm"], nrm_str=1.15, uv_scale=4.2)
    make_mat("Mat_Webbing_Black", (0.034, 0.040, 0.050), rough=0.76, metal=0.05,
             nrm_tex=tex["cordura_nrm"], nrm_str=0.75, uv_scale=5.5)
    make_mat("Mat_Glove_Palm", (0.14, 0.15, 0.17), rough=0.68, metal=0.02,
             alb_tex=tex["palm_alb"], nrm_tex=tex["palm_nrm"], nrm_str=1.05, uv_scale=3.2)
    make_mat("Mat_Reflector", (0.88, 0.91, 0.94), rough=0.22, metal=0.45, coat=0.5)
    make_mat("Mat_Titanium", (0.58, 0.63, 0.68), rough=0.30, metal=0.88)
    make_mat("Mat_Bronze", (0.74, 0.46, 0.17), rough=0.34, metal=0.74)
    make_mat("Mat_Watch_Face", (1.0, 1.0, 1.0), rough=0.10, metal=0.08,
             alb_tex=tex["watch_alb"], coat=0.9, emit_color=(0.10, 0.24, 0.18), emit_str=0.08)
    make_mat("Mat_Cork", (0.56, 0.39, 0.23), rough=0.84, metal=0.0,
             alb_tex=tex["cork_alb"], nrm_tex=tex["cork_nrm"], nrm_str=1.0, uv_scale=2.8)
    make_mat("Mat_Carbon", (0.12, 0.13, 0.15), rough=0.34, metal=0.28,
             alb_tex=tex["carbon_alb"], nrm_tex=tex["carbon_nrm"], nrm_str=0.9, uv_scale=3.5, coat=0.45)
    make_mat("Mat_Orange_Anodized", (0.86, 0.28, 0.08), rough=0.32, metal=0.58, coat=0.3)
    make_mat("Mat_Map_Paper", (1.0, 1.0, 1.0), rough=0.86, metal=0.0,
             alb_tex=tex["map_alb"], nrm_tex=tex["map_nrm"], nrm_str=0.65, uv_scale=1.0)
    make_mat("Mat_Map_Back", (0.82, 0.78, 0.68), rough=0.90, metal=0.0,
             nrm_tex=tex["map_nrm"], nrm_str=0.5, uv_scale=1.0)
    make_mat("Mat_Bottle_Blue", (0.18, 0.45, 0.62), rough=0.28, metal=0.52, coat=0.42)
    make_mat("Mat_Food_Foil", (1.0, 1.0, 1.0), rough=0.44, metal=0.32,
             alb_tex=tex["food_alb"], nrm_tex=tex["food_nrm"], nrm_str=0.9, uv_scale=1.0)
    make_mat("Mat_Food_Bar", (0.68, 0.48, 0.24), rough=0.88, metal=0.0,
             nrm_tex=tex["cork_nrm"], nrm_str=1.1, uv_scale=4.0)
    make_mat("Mat_Hot_Tea", (0.32, 0.14, 0.06), rough=0.12, metal=0.06, coat=0.8)
    make_mat("Mat_Flame", (1.0, 0.66, 0.18), rough=0.2, metal=0.0,
             emit_color=(1.0, 0.62, 0.16), emit_str=4.2)
    make_mat("Mat_Sat_Screen", (0.10, 0.36, 0.24), rough=0.14, metal=0.05, coat=0.7,
             emit_color=(0.18, 0.85, 0.54), emit_str=1.4)
    make_mat("Mat_Gauze_White", (0.91, 0.89, 0.84), rough=0.90, metal=0.0,
             nrm_tex=tex["cordura_nrm"], nrm_str=0.85, uv_scale=5.0)
    make_mat("Mat_Med_Red", (0.76, 0.14, 0.10), rough=0.54, metal=0.0)
    make_mat("Mat_Duct_Silver", (0.56, 0.60, 0.64), rough=0.38, metal=0.48,
             nrm_tex=tex["cordura_nrm"], nrm_str=0.55, uv_scale=6.0)
    make_mat("Mat_Cardboard", (0.48, 0.36, 0.24), rough=0.92, metal=0.0)

    return mats


# ---------------------------------------------------------------------------
# 1. 第一人称高精前臂 + 冲锋衣袖口 + 户外腕表(左手) + 三节分指防风手套
# ---------------------------------------------------------------------------
def build_fp_forearm(side, parent, mats):
    """side = +1 左臂(L), -1 右臂(R)。"""
    suf = "L" if side > 0 else "R"
    bm = bmesh.new()
    mat_list = [
        mats["Mat_Shell_Tint"],       # 0 冲锋衣硬壳主布
        mats["Mat_Cordura_Dark"],     # 1 深炭耐磨 Cordura
        mats["Mat_Webbing_Black"],    # 2 哑光黑压胶/魔术贴/腕表带
        mats["Mat_Glove_Palm"],       # 3 手套防滑硅胶山羊皮掌心
        mats["Mat_Reflector"],        # 4 3M 反光滚边
        mats["Mat_Titanium"],         # 5 拉丝钛合金表壳/金属扣
        mats["Mat_Watch_Face"],       # 6 户外海拔腕表表盘
        mats["Mat_Bronze"],           # 7 铜金小织唛/表冠点缀
    ]

    # 自然布料褶皱函数：在腕口收缩处与肘弯内侧形成柔和斜向衣褶，告别光滑塑料管
    def sleeve_wrinkle(ang, t, z):
        # t=0 在腕口 (-0.285), t=1 在肘部 (+0.03)
        cuff_gather = math.exp(-((t - 0.14) / 0.14) ** 2) * 0.042 * math.cos(ang * 5.0 + side * 0.8)
        mid_fold = math.sin(t * math.pi) * 0.026 * math.sin(ang * 2.0 + t * 5.5 * side)
        inner_crease = max(0.0, -math.cos(ang)) * 0.022 * math.sin(t * math.pi * 3.0)
        return cuff_gather + mid_fold - inner_crease

    fore_rings = [
        (-0.292, 0.064, 0.060, 0.000,  0.000),
        (-0.268, 0.072, 0.069, 0.000,  0.002),
        (-0.236, 0.080, 0.078, 0.001 * side, 0.004),
        (-0.195, 0.084, 0.082, 0.002 * side, 0.005),
        (-0.145, 0.087, 0.085, 0.002 * side, 0.005),
        (-0.095, 0.089, 0.089, 0.001 * side, 0.004),
        (-0.045, 0.088, 0.090, 0.000,  0.003),
        ( 0.015, 0.084, 0.087, 0.000,  0.001),
        ( 0.055, 0.078, 0.082, 0.000,  0.000),
    ]

    def sleeve_mat(j, zm):
        # 袖口末端深炭加强边
        if zm < -0.262:
            return 1
        return 0

    bm_add_loft(
        bm, fore_rings, segs=36, exp_xy=0.88, cap_bottom=True, cap_top=True,
        mat_idx=0, wrinkle_fn=sleeve_wrinkle, uv_scale=(1.4, 1.3), ring_mat_fn=sleeve_mat,
    )

    # 贴合式前臂外侧耐磨 Cordura 压胶拼片（极薄弧面贴合，无凸起黑球）
    panel_rings = [
        (-0.180, 0.089, 0.088, side * 0.005, 0.009),
        (-0.115, 0.092, 0.092, side * 0.006, 0.011),
        (-0.045, 0.092, 0.093, side * 0.005, 0.010),
        ( 0.010, 0.087, 0.089, side * 0.003, 0.007),
    ]
    # 仅在外背侧生成半周弧面（用小段压胶条 + 反光细条替代粗大椭球）
    seam_pts = [
        (side * 0.084, 0.016, -0.260),
        (side * 0.088, 0.018, -0.175),
        (side * 0.090, 0.016, -0.085),
        (side * 0.085, 0.012,  0.010),
    ]
    bm_add_tube(bm, seam_pts, radii=0.0042, segs=8, mat_idx=2)
    bm_add_tube(bm, [(p[0] * 1.01, p[1] - 0.010, p[2]) for p in seam_pts[:3]], radii=0.0026, segs=8, mat_idx=4)

    # 立体防风魔术贴收紧袖口套（圆润包边略高于褶皱外缘，零穿插锯齿）+ Hypalon 锯齿调节搭扣
    bm_add_loft(
        bm,
        [
            (-0.298, 0.068, 0.065, 0, 0.000),
            (-0.282, 0.075, 0.072, 0, 0.001),
            (-0.260, 0.080, 0.077, 0, 0.002),
            (-0.252, 0.078, 0.075, 0, 0.002),
        ],
        segs=36, exp_xy=0.86, cap_bottom=True, cap_top=True, mat_idx=1,
    )
    # 魔术贴腕带（紧贴袖口外周 + 末端橡胶抓捏拉片）
    cuff_strap = []
    for k in range(13):
        a = -0.30 + k * 0.19
        cuff_strap.append((side * math.sin(a) * 0.0805, -math.cos(a) * 0.0765, -0.276))
    bm_add_tube(bm, cuff_strap, radii=(0.0082, 0.0034), segs=10, mat_idx=2)
    bm_add_rounded_box(bm, (0.014, 0.032, 0.019), center=(side * 0.079, 0.004, -0.276), rot=(0, 0, side * 0.12), bevel=0.0035, segs=2, mat_idx=2)
    for dz in (-0.0045, 0.0, 0.0045):
        bm_add_rounded_box(bm, (0.005, 0.013, 0.0024), center=(side * 0.086, 0.004, -0.276 + dz), bevel=0.001, segs=1, mat_idx=7)

    # 左腕专属：高山 ABC 海拔气压运动腕表（完整露在袖口与手套之间，独立平面 UV 表盘清晰锐利）
    if side > 0:
        bm_add_loft(
            bm,
            [(-0.324, 0.063, 0.059, 0, -0.001), (-0.300, 0.065, 0.061, 0, -0.001)],
            segs=32, exp_xy=0.84, cap_bottom=False, cap_top=False, mat_idx=2,
        )
        wx, wy, wz = 0.060, -0.024, -0.314
        wrot = (0.0, math.radians(68), math.radians(-22))
        wmat = Matrix.Translation(Vector((wx, wy, wz))) @ Euler(wrot, "XYZ").to_matrix().to_4x4()
        # 钛合金表壳与深黑表圈
        bm_add_cylinder(bm, 0.027, 0.025, 0.013, center=(wx, wy, wz), rot=wrot, segs=32, mat_idx=5)
        bm_add_cylinder(bm, 0.0235, 0.0235, 0.0145, center=(wx, wy, wz), rot=wrot, segs=32, mat_idx=2)
        # 独立平面圆形 UV 表盘面（z = +0.0076 朝表壳外法向，完整显示刻度、红北标与海拔数码！）
        uv_layer = bm.loops.layers.uv.verify()
        disc_r = 0.0215
        disc_n = 32
        vc = bm.verts.new(wmat @ Vector((0.0, 0.0, 0.0078)))
        ring_v = []
        for i in range(disc_n):
            a = 2.0 * math.pi * i / disc_n
            ring_v.append(bm.verts.new(wmat @ Vector((math.cos(a) * disc_r, math.sin(a) * disc_r, 0.0078))))
        for i in range(disc_n):
            ni = (i + 1) % disc_n
            a0 = 2.0 * math.pi * i / disc_n
            a1 = 2.0 * math.pi * ni / disc_n
            f = bm.faces.new((vc, ring_v[i], ring_v[ni]))
            f.material_index = 6
            f.smooth = True
            f.loops[0][uv_layer].uv = (0.5, 0.5)
            f.loops[1][uv_layer].uv = (0.5 + 0.48 * math.cos(a0), 0.5 + 0.48 * math.sin(a0))
            f.loops[2][uv_layer].uv = (0.5 + 0.48 * math.cos(a1), 0.5 + 0.48 * math.sin(a1))
        # 表耳与铜金表冠
        bm_add_cylinder(bm, 0.0038, 0.0038, 0.007, center=(wx + 0.006, wy - 0.007, wz - 0.027), rot=(0, 0, 0), segs=12, mat_idx=7)

    # --- 高精五指高山防风手套（腕口护套 + 立体手背护甲 + 防滑硅胶掌心 + 三节分指弯曲）---
    # 手套内收腕口
    bm_add_loft(
        bm,
        [(-0.330, 0.056, 0.053, 0, -0.002), (-0.300, 0.062, 0.058, 0, -0.001)],
        segs=28, exp_xy=0.82, cap_bottom=False, cap_top=True, mat_idx=2,
    )
    # 立体手掌主体（流线渐收，非生硬方块）
    palm_rings = [
        (-0.412, 0.026, 0.050, -side * 0.006, -0.008),   # 指根横棱
        (-0.388, 0.031, 0.056, -side * 0.002, -0.006),   # 掌中丰满
        (-0.356, 0.033, 0.054,  side * 0.001, -0.005),   # 大鱼际
        (-0.326, 0.032, 0.046,  side * 0.002, -0.003),   # 腕骨衔接
    ]
    bm_add_loft(bm, palm_rings, segs=28, exp_xy=0.68, cap_bottom=True, cap_top=True, mat_idx=1, uv_scale=(1.5, 1.5))

    # 掌心山羊皮防滑加厚垫（略偏掌心内侧 -side）
    bm_add_rounded_box(
        bm, (0.022, 0.088, 0.080), center=(-side * 0.022, -0.009, -0.370),
        rot=(0.06, 0, 0), bevel=0.009, segs=3, mat_idx=3,
    )
    # 手背三道立体 TPU 护指节防撞脊 + 反光 Logo 条
    for ky in (-0.030, -0.002, 0.026):
        bm_add_rounded_box(
            bm, (0.015, 0.022, 0.024), center=(side * 0.024, ky - 0.004, -0.402),
            rot=(0.05, 0, 0), bevel=0.006, segs=2, mat_idx=2,
        )
    bm_add_rounded_box(bm, (0.006, 0.046, 0.009), center=(side * 0.032, -0.006, -0.354), bevel=0.002, segs=2, mat_idx=4)
    # 手背立体车缝装饰条
    bm_add_tube(
        bm,
        [(side * 0.031, -0.026, -0.335), (side * 0.032, -0.028, -0.386)],
        radii=0.0024, segs=6, mat_idx=2,
    )
    bm_add_tube(
        bm,
        [(side * 0.031, 0.018, -0.335), (side * 0.032, 0.016, -0.386)],
        radii=0.0024, segs=6, mat_idx=2,
    )

    # 四根三节自然微曲手指（含近端/中端/远端指节渐细与指尖耐磨皮套）
    finger_specs = [
        # (y偏移, 近节长, 中节长, 末节长, 根径, 握曲度)
        (-0.038, 0.038, 0.026, 0.020, 0.0138, 1.00),  # 食指
        (-0.012, 0.042, 0.029, 0.022, 0.0144, 1.05),  # 中指
        ( 0.014, 0.039, 0.026, 0.020, 0.0136, 1.10),  # 无名指
        ( 0.038, 0.032, 0.021, 0.017, 0.0122, 1.15),  # 小指
    ]
    for fy, l1, l2, l3, fr, curl in finger_specs:
        z0 = -0.410
        p0 = (side * 0.008, fy - 0.005, z0)
        p1 = (-side * 0.006 * curl, fy - 0.007, z0 - l1 * 0.94)
        p2 = (-side * 0.028 * curl, fy - 0.008, z0 - l1 * 0.94 - l2 * 0.78)
        p3 = (-side * 0.052 * curl, fy - 0.008, z0 - l1 * 0.94 - l2 * 0.78 - l3 * 0.42)
        # 指背耐磨 Cordura 主体（平滑三节半径变化）
        bm_add_tube(
            bm, [p0, p1, p2],
            radii=[fr * 1.02, fr * 0.95, fr * 0.88],
            segs=14, mat_idx=1, cap=True,
        )
        # 指尖防滑山羊皮包裹节
        bm_add_tube(
            bm, [p2, p3],
            radii=[fr * 0.88, fr * 0.72],
            segs=14, mat_idx=3, cap=True,
        )
        bm_add_ellipsoid(bm, (fr*.73,fr*.72,fr*.72), center=p3, u_segs=14, v_segs=8, mat_idx=3)
        # 指关节小折痕环
        bm_add_ellipsoid(bm, (fr * 0.98, fr * 0.96, fr * 0.55), center=p1, u_segs=12, v_segs=8, mat_idx=2)

    # 独立对握大拇指（虎口防磨补强 + 两节自然对扣）
    th_p0 = (-side * 0.006, -0.044, -0.344)
    th_p1 = (-side * 0.026, -0.068, -0.376)
    th_p2 = (-side * 0.048, -0.068, -0.402)
    th_p3 = (-side * 0.056, -0.056, -0.422)
    bm_add_tube(bm, [th_p0, th_p1, th_p2], radii=[0.0185, 0.0160, 0.0145], segs=14, mat_idx=1, cap=True)
    bm_add_tube(bm, [th_p2, th_p3], radii=[0.0145, 0.0118], segs=14, mat_idx=3, cap=True)
    bm_add_ellipsoid(bm, (.012,.012,.012), center=th_p3, u_segs=14, v_segs=8, mat_idx=3)
    bm_add_ellipsoid(bm, (0.016, 0.018, 0.020), center=(-side * 0.016, -0.042, -0.354), u_segs=12, v_segs=8, mat_idx=3)

    return create_mesh_obj(f"FP_Forearm_{suf}", bm, mat_list=mat_list, parent=parent)


# ---------------------------------------------------------------------------
# 2. 近景高精三节碳纤维登山杖（软木人体工学握把 + 编织腕带 + 金属外锁）
# ---------------------------------------------------------------------------
# 持物姿态以握把轴为原点。右手在 +X，前方 +Y，杖尖 -Z。
# 左手复用镜像网格。腕表单独挂在左手，切换道具时腕口不会移动。
def grip_mesh(name, bm, parent, materials):
    bake_occlusion(bm)
    return create_mesh_obj(name, bm, mat_list=materials, parent=parent)


def build_grip(parent, mats):
    bm = bmesh.new()
    materials = [mats['Mat_' + key] for key in (
        'Cordura_Dark', 'Webbing_Black', 'Glove_Palm', 'Shell_Tint', 'Orange_Anodized', 'Reflector')]
    # 逐截面塑形，由腕关节经掌丘收至指根。截面长轴沿食指到小指。
    palm = [(-.107,.025,.031,.028,.019), (-.083,.030,.039,.024,.013),
            (-.058,.031,.045,.020,.009), (-.038,.029,.050,.021,.003),
            (-.022,.023,.051,.032,0), (-.003,.020,.049,.036,-.002),
            (.011,.016,.047,.034,-.003), (.023,.010,.041,.027,-.003)]
    bm_add_loft(bm, palm, segs=28, exp_xy=.79, mat_idx=0)
    bmesh.ops.rotate(bm, cent=(0,0,0), matrix=Matrix.Rotation(-math.pi/2, 3, 'X'), verts=list(bm.verts))

    # 每根手指绕过杖柄前侧再向掌心收回，指腹和指尖共用连续曲面。
    for i, (z, radius, end) in enumerate(((.035,.0128,207),(.011,.0131,219),
                                         (-.013,.0125,214),(-.035,.0114,190))):
        path, sizes = [], []
        for deg, bulge in [(1,1.30),(22,1.18),(44,1.06),(62,1.08),(74,.97),(87,1.01),
                           (109,1.02),(128,.95),(143,.89),(155,.96),(end-18,.94),
                           (end-7,.76),(end,.41),(end+2,.14)]:
            a = math.radians(deg)
            r = radius * bulge
            path.append(((.017+r)*math.cos(a), (.019+r)*math.sin(a),
                         z - .005 * math.sin(a) + .001*i))
            sizes.append((r, radius * min(bulge,1.05)))
        old_faces = set(bm.faces)
        bm_add_tube(bm, path, sizes, segs=16, mat_idx=0, uv_scale=(.38,.52))
        for f in set(bm.faces) - old_faces:
            center = f.calc_center_median()
            if center.x < -.018:
                f.material_index = 2
        seam = [(x,y,h+radius*.94) for x,y,h in path[2:10]]
        bm_add_tube(bm, seam, .00074, segs=6, mat_idx=1)

    # 拇指从腕部内侧斜跨虎口，末节压住食指外侧。两条明线沿拼片收边。
    thumb = [(-.001,-.064,-.006),(-.009,-.051,.007),(-.011,-.039,.022),
             (-.014,-.032,.034),(-.021,-.026,.043),(-.028,-.017,.048),
             (-.033,-.006,.051),(-.034,.005,.051),(-.031,.014,.049),
             (-.027,.020,.047),(-.024,.023,.046)]
    bm_add_tube(bm, thumb, [.018,.022,.021,.018,.016,.015,.014,.0135,.012,.008,.003],
                segs=20, mat_idx=0, uv_scale=(.44,.56))
    bm_add_tube(bm, [(-.023,-.063,.002),(-.030,-.051,.012),(-.031,-.039,.023),
                     (-.031,-.032,.035),(-.036,-.026,.043),(-.042,-.017,.048),
                     (-.046,-.006,.051),(-.047,.005,.051),(-.042,.014,.048)],
                .0009, segs=6, mat_idx=1)
    bm_add_tube(bm, [(-.023,-.048,.028),(-.025,-.039,.036),(-.028,-.033,.043),
                     (-.032,-.026,.054),(-.035,-.017,.060),(-.039,-.006,.063)],
                .0006, segs=6, mat_idx=4)

    # 袖管朝肘部后下方走，在收紧带之后形成不对称斜褶。
    hand = set(bm.verts)
    def fold(a,t,z):
        w = .08 * math.cos(6*a + 11*t) + .045 * math.sin(9*a - 5*t)
        return w * math.exp(-t*2.8) + .048 * math.sin(3*a + 21*t)
    rings = [(.039,.038),(.047,.046),(.050,.054),(.061,.055),(.067,.051),
             (.077,.056),(.087,.057),(.096,.054),(.111,.061),(.134,.062),
             (.146,.060),(.158,.065),(.190,.068),(.237,.070),(.292,.072)]
    rows = bm_add_loft(bm, [(z,r,r*.94) for z,r in rings], segs=36, exp_xy=.92,
                       mat_idx=3, wrinkle_fn=fold)
    for idx,paint in [(29,1),(30,3),(31,1)]:
        bm_add_tube(bm, [tuple(row[idx].co) for row in rows[2:]], .0012, segs=6, mat_idx=paint)
    cuff = [(-.025,.034),(-.021,.040),(-.014,.042),(.011,.043),(.014,.044),
            (.017,.046),(.040,.049),(.043,.048),(.046,.044)]
    bm_add_loft(bm, [(z,r,r*.91) for z,r in cuff], segs=36, exp_xy=.86,
                ring_mat_fn=lambda j,z: 0 if j in (1,4,6) else 1)
    bm_add_rounded_box(bm,(.042,.006,.022),center=(-.008,.044,.028),bevel=.0026,mat_idx=1)
    for k in range(3):
        bm_add_rounded_box(bm,(.002,.002,.012),center=(-.021+k*.005,.047,.028),
                           rot=(0,-.32,0),bevel=.0006,segs=1,mat_idx=4)
    frame = Matrix.Translation((.028,-.086,-.019)) @ Vector((.28,-1,-.32)).to_track_quat('Z','Y').to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=frame, verts=[v for v in bm.verts if v not in hand])
    return grip_mesh('FP_Grip',bm,parent,materials)


def build_watch(parent, mats):
    bm = bmesh.new()
    colors = [mats['Mat_'+k] for k in ('Webbing_Black','Titanium','Orange_Anodized','Watch_Face')]
    bm_add_loft(bm, [(z,r,r) for z,r in [(-.014,.024),(-.007,.027),(-.004,.028),
                (0,.028),(.001,.027),(.002,.023),(.001,.021)]], segs=40,exp_xy=1,
                cap_top=False,ring_mat_fn=lambda j,z: [0,0,1,0,0,1][j])
    bm_add_cylinder(bm,.0214,.0214,.001,center=(0,0,0),segs=40,mat_idx=3)
    uv = bm.loops.layers.uv.verify()
    for f in bm.faces:
        if f.material_index == 3:
            for lp in f.loops:
                lp[uv].uv = (.5+lp.vert.co.x/.043,.5+lp.vert.co.y/.043)
    for a in range(12):
        t = a*math.pi/6
        bm_add_rounded_box(bm,(.0016,.003,.0012),center=(-.0245*math.sin(t),.0245*math.cos(t),.002),
                           rot=(0,0,t),bevel=.0003,segs=1,mat_idx=2 if a%3==0 else 1)
    bm_add_cylinder(bm,.004,.004,.006,center=(.028,0,-.005),rot=(0,1.57,0),segs=14,mat_idx=2)
    frame = Matrix.Translation((.017,-.096,.028)) @ Euler((.42,-.24,.12)).to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=frame, verts=list(bm.verts))
    return create_mesh_obj('FP_Watch',bm,mat_list=colors,parent=parent)


def build_fp_pole(parent, mats):
    bm = bmesh.new()
    mat_list = [
        mats["Mat_Carbon"],           # 0 碳纤维上节杖身
        mats["Mat_Titanium"],         # 1 拉丝合金中下节
        mats["Mat_Cork"],             # 2 人体工学天然软木握把
        mats["Mat_Webbing_Black"],    # 3 腕带与 EVA 延伸防滑握把
        mats["Mat_Orange_Anodized"],  # 4 阳极氧化橙点缀与锁扣
        mats["Mat_Bronze"],           # 5 顶帽铜金装饰环
    ]

    # 软木凹腰及一体成型的斜面掌托，细橙圈嵌在黑色包胶内。
    profile = [(-.112,.013,.014),(-.096,.015,.016),(-.080,.019,.020),
               (-.072,.022,.023),(-.068,.022,.023),(-.063,.020,.022),
               (-.050,.017,.019),(-.022,.018,.020),(.004,.018,.020),
               (.032,.017,.019),(.049,.017,.019),(.060,.018,.021),
               (.068,.022,.025),(.071,.024,.028),(.076,.024,.028),
               (.078,.024,.028),(.081,.025,.029),(.086,.024,.028),
               (.090,.020,.023),(.092,.014,.016),(.0925,.008,.009)]
    bm_add_loft(bm, profile, segs=36, exp_xy=.86, uv_scale=(.48,.72),
                ring_mat_fn=lambda j,z: 4 if j in (3,14) else 2 if 4<=j<=12 else 3)
    # 顶帽压印的双峰标识
    for pts in [[(-.010,-.004),(-.003,.006),(.004,-.004)],[(.001,.001),(.005,.005),(.011,-.004)]]:
        bm_add_tube(bm,[(x,y,.0926) for x,y in pts],.0011,segs=7,mat_idx=4)
    # 贴腕的扁织带，两侧都回到顶帽下的同一个带槽。
    strap = [(.006,-.024,.077),(.022,-.048,.057),(.050,-.071,.030),
             (.068,-.078,-.003),(.067,-.082,-.033),(.050,-.088,-.058),
             (.025,-.091,-.064),(-.002,-.087,-.056),(-.021,-.085,-.038),
             (-.032,-.084,-.013),(-.036,-.069,.015),(-.025,-.052,.048),
             (-.006,-.026,.076)]
    bm_add_tube(bm,strap,(.002,.006),segs=12,mat_idx=3,uv_scale=(.14,1.1))
    bm_add_rounded_box(bm,(.025,.006,.012),center=(0,-.027,.077),bevel=.002,mat_idx=3)
    bm_add_loft(bm,[(-.218,.011,.011),(-.215,.013,.013),(-.114,.014,.014),(-.109,.013,.014)],
                segs=20,mat_idx=3)
    # 4) 碳纤维上节杖身 + 外锁 FlickLock 金属扳扣 + 拉丝合金下节
    bm_add_cylinder(bm, 0.0098, 0.0108, 0.44, center=(0, 0, -0.43), segs=20, mat_idx=0, uv_scale=(2.0, 4.0))
    # 阳极橙色安全警示涂装环
    bm_add_cylinder(bm, 0.0109, 0.0109, 0.042, center=(0, 0, -0.34), segs=20, mat_idx=4)
    # FlickLock 金属外锁扣（夹环 + 翻盖扳手 + 调节螺丝）
    bm_add_cylinder(bm, 0.0138, 0.0135, 0.036, center=(0, 0, -0.64), segs=20, mat_idx=3)
    bm_add_rounded_box(bm, (0.010, 0.014, 0.032), center=(0.015, 0.002, -0.638), rot=(0, 0.14, 0), bevel=0.002, segs=2, mat_idx=4)
    bm_add_cylinder(bm, 0.0042, 0.0042, 0.016, center=(-0.012, 0.002, -0.64), rot=(0, math.pi * 0.5, 0), segs=12, mat_idx=1)
    # 中下节拉丝合金杖身 + 雪托 + 钨钢杖尖
    bm_add_cylinder(bm, 0.0072, 0.0086, 0.52, center=(0, 0, -0.90), segs=16, mat_idx=1)
    bm_add_cylinder(bm, 0.038, 0.032, 0.010, center=(0, 0, -1.08), segs=20, mat_idx=3)
    bm_add_cylinder(bm, 0.0038, 0.0082, 0.048, center=(0, 0, -1.14), segs=14, mat_idx=3)

    return grip_mesh('FP_Pole', bm, parent, mat_list)


# ---------------------------------------------------------------------------
# 3. 高精近景手持道具（帐内与室外 1P 共享）
# ---------------------------------------------------------------------------
def build_map_hand(parent, mats):
    """以右侧纸边为原点，拇指在纸面，四指在纸背。左侧由运行时镜像。"""
    bm = bmesh.new()
    materials = [mats['Mat_' + key] for key in (
        'Cordura_Dark', 'Webbing_Black', 'Glove_Palm', 'Shell_Tint', 'Orange_Anodized', 'Reflector')]
    bm_add_ellipsoid(bm, (.032,.027,.052), (.031,.009,-.013), rot=(0,-.46,0), u_segs=24)
    for i, z in enumerate((.027,.006,-.015,-.035)):
        x = (-.039,-.044,-.038,-.027)[i]
        path = [(.032,.017,z-.012),(.016,.016,z-.006),(.003,.012,z),
                (x*.47,.011,z+.002),(x*.74,.010,z+.005),(x+.005,.010,z+.006),
                (x,.010,z+.006),(x-.002,.010,z+.006)]
        bm_add_tube(bm, path, [.014,.013,.011,.011,.010,.009,.006,.002], segs=14)
    thumb = [(.043,-.002,-.037),(.032,-.013,-.022),(.017,-.019,-.010),
             (.005,-.017,.002),(-.006,-.015,.009),(-.016,-.014,.014),
             (-.026,-.013,.020),(-.031,-.013,.023),(-.035,-.013,.025),(-.037,-.013,.026)]
    bm_add_tube(bm, thumb, [.022,.024,.022,.017,.016,.0145,.0135,.011,.007,.002], segs=20)
    bm_add_tube(bm, [(.039,-.035,-.022),(.024,-.039,-.010),(.012,-.032,.002),
                     (0,-.029,.011),(-.012,-.027,.018),(-.023,-.024,.025)],
                .00085, segs=7, mat_idx=1)
    bm_add_tube(bm, [(.032,.004,-.016),(.053,-.009,-.041),(.066,-.026,-.062),
                     (.080,-.050,-.084)], [.032,.038,.037,.042], segs=24)
    # 袖口收紧带，反光织条与前臂折皱。
    def sleeve(t):
        return (.049 + .48*t,-.006 - .68*t,-.037 - .62*t)
    for start,end,r,mat in [(.017,.068,.043,1),(.038,.056,.045,0),(.050,.053,.0455,4),
                            (.069,.076,.056,1),(.076,.080,.056,5)]:
        bm_add_tube(bm, [sleeve(t) for t in (start,start+.001,end-.001,end)],
                    [r-.001,r,r,r-.001], segs=26, mat_idx=mat)
    profile = [(.057,.042),(.064,.052),(.071,.055),(.085,.055),(.095,.061),
               (.103,.062),(.109,.057),(.118,.061),(.125,.065),(.134,.063),
               (.146,.060),(.163,.068),(.184,.066),(.212,.072),(.33,.078)]
    bm_add_tube(bm,[sleeve(t) for t,r in profile],[r for t,r in profile],segs=32,mat_idx=3)
    return grip_mesh('FP_MapHand',bm,parent,materials)


def build_fp_map(parent, mats):
    """四折立体折叠纸质地形图（真实 W 折波浪起伏 + 正反双面材质 + 高精等高线贴图）。"""
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.verify()
    mat_list = [mats["Mat_Map_Paper"], mats["Mat_Map_Back"]]

    w, h = 0.30, 0.21
    nx, ny = 24, 14
    thick = 0.0018

    def z_fold(u, v):
        # 四折手风琴柔和波峰波谷（x=0.25/0.5/0.75 为折线）+ 微微向下自然垂弧
        wave = 0.012 * math.sin(u * 2.0 * math.pi * 2.0 - math.pi * 0.5)
        # 在四等分折痕处略锐化折角
        tri = 0.008 * (1.0 - abs(((u * 4.0) % 2.0) - 1.0) * 2.0)
        bow = -0.009 * ((v - 0.5) * 2.0) ** 2
        corner_curl = 0.004 * math.sin(u * math.pi) * (v - 0.5)
        return wave * 0.45 + tri * 0.75 + bow + corner_curl

    # 两侧纸边留出指腹宽度的平整区域，朝 Blender -Y 的纸面正对玩家。
    front = []
    back = []
    for j in range(ny + 1):
        v = j / ny
        fz_row = []
        bz_row = []
        for i in range(nx + 1):
            u = i / nx
            x = (u - 0.5) * w
            z = (v - 0.5) * h
            y = -z_fold(u, v) * min(1, max(0, min(u,1-u)*12 - 1.5))
            fz_row.append(bm.verts.new((x, y - thick * 0.5, z)))
            bz_row.append(bm.verts.new((x, y + thick * 0.5, z)))
        front.append(fz_row)
        back.append(bz_row)

    for j in range(ny):
        v0, v1 = j / ny, (j + 1) / ny
        for i in range(nx):
            u0, u1 = i / nx, (i + 1) / nx
            # 正面法线朝 -Y（导出后朝 Three.js +Z，正对镜头！）
            f1 = bm.faces.new((front[j][i], front[j][i + 1], front[j + 1][i + 1], front[j + 1][i]))
            f1.material_index = 0
            f1.smooth = True
            for lp, uv in zip(f1.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
                lp[uv_layer].uv = uv
            # 背面法线朝 +Y
            f2 = bm.faces.new((back[j][i + 1], back[j][i], back[j + 1][i], back[j + 1][i + 1]))
            f2.material_index = 1
            f2.smooth = True
            for lp, uv in zip(f2.loops, ((u1, v0), (u0, v0), (u0, v1), (u1, v1))):
                lp[uv_layer].uv = uv

    # 封四条极薄纸边
    for i in range(nx):
        bm.faces.new((front[0][i + 1], front[0][i], back[0][i], back[0][i + 1])).material_index = 1
        bm.faces.new((front[ny][i], front[ny][i + 1], back[ny][i + 1], back[ny][i])).material_index = 1
    for j in range(ny):
        bm.faces.new((front[j][0], front[j + 1][0], back[j + 1][0], back[j][0])).material_index = 1
        bm.faces.new((front[j + 1][nx], front[j][nx], back[j][nx], back[j + 1][nx])).material_index = 1

    return create_mesh_obj("FP_Prop_Map", bm, mat_list=mat_list, parent=parent)


def build_fp_bottle(parent, mats):
    """细腰运动壶。握持处与杖柄同径，开盖后的饮水嘴沿 +Z。"""
    bm = bmesh.new()
    materials = [mats['Mat_'+key] for key in (
        'Bottle_Blue','Webbing_Black','Titanium','Orange_Anodized','Reflector')]
    profile = [(-.112,.025),(-.110,.029),(-.106,.030),(-.100,.030),
               (-.098,.029),(-.074,.029),(-.066,.028),(-.049,.021),(-.041,.020),
               (.042,.020),(.051,.021),(.066,.028),(.071,.029),(.087,.029),
               (.091,.028),(.100,.020),(.103,.018),(.105,.0185),(.109,.0185),
               (.110,.020),(.120,.020),(.122,.018),(.123,.010),(.129,.009),
               (.130,.010),(.133,.010),(.134,.008),(.134,.0055),(.123,.0055)]
    def paint(j,z):
        if j in (3,17,24):
            return 3
        if j in (0,1,2,15,16,25,26):
            return 2
        return 1 if j>=18 or j==8 else 0
    bm_add_loft(bm,[(z,r,r) for z,r in profile],segs=36,exp_xy=1,ring_mat_fn=paint)
    for i in range(24):
        a = math.tau*i/24
        bm_add_rounded_box(bm,(.002,.002,.009),(.020*math.cos(a),.020*math.sin(a),.115),
                           rot=(0,0,a),bevel=.0005,segs=1,mat_idx=1)
    # 橡胶提环与双峰印花
    bm_add_tube(bm,[(.017,0,.115),(.026,0,.115),(.036,0,.109),(.039,0,.095),
                    (.037,0,.084),(.029,0,.079),(.024,0,.083)],(.002,.003),segs=10,mat_idx=3)
    for pts in [[(-.012,.074),(-.004,.085),(.004,.074)],[(0,.079),(.005,.084),(.012,.074)]]:
        bm_add_tube(bm,[(x,-math.sqrt(.029**2-x*x),z) for x,z in pts],.00135,segs=8,mat_idx=4)
    return grip_mesh('FP_Prop_Bottle',bm,parent,materials)


def build_fp_food(parent, mats):
    """压纹热封袋和撕开的银色内膜，露出混合坚果谷物棒。"""
    bm = bmesh.new()
    materials = [mats['Mat_'+key] for key in ('Food_Foil','Food_Bar','Titanium','Cork','Cardboard')]
    rows = bm_add_loft(bm,[(-.082,.026,.001),(-.074,.026,.0015),(-.060,.023,.011),
        (-.045,.021,.014),(.036,.020,.015),(.052,.021,.016),(.059,.023,.015),
        (.067,.022,.016),(.071,.024,.017),(.068,.022,.015),(.053,.019,.013)],
        segs=32,exp_xy=.48,ring_mat_fn=lambda j,z: 2 if j>=7 else 0,
        wrinkle_fn=lambda a,t,z:.038*math.sin(11*a+t*8)+.018*math.cos(7*a-t*13))
    for row in rows[7:10]:
        for i,v in enumerate(row):
            v.co.z += .003*math.sin(i*2.4) + .004*math.sin(i*.72) - .012*max(0,-v.co.y/.017)
    bm_add_loft(bm,[(.042,.017,.010),(.061,.018,.012),(.109,.018,.012),
                    (.115,.016,.010),(.117,.013,.007)],segs=24,exp_xy=.39,mat_idx=1,
                wrinkle_fn=lambda a,t,z:.039*math.sin(14*a+t*11))
    rng = np.random.default_rng(729)
    for i in range(95):
        x,y,z = rng.uniform([-.015,-.010,.064],[.015,.010,.112])
        if i<22:
            z = .115
        elif i<64:
            y = -.011 if i%2 else .011
        else:
            x = -.017 if i%2 else .017
        bm_add_ellipsoid(bm,(.002,.0016,rng.uniform(.002,.004)),(x,y,z),
                         rot=(rng.random(),rng.random()*3,0),u_segs=6,v_segs=4,mat_idx=3+i%2)
    return grip_mesh('FP_Prop_Food',bm,parent,materials)


def build_fp_mug(parent, mats):
    """拉丝钛杯（空心卷口 + 侧焊双折叠丝柄 + 热茶液面）。"""
    bm = bmesh.new()
    mat_list = [mats["Mat_Titanium"], mats["Mat_Hot_Tea"], mats["Mat_Bronze"]]
    # 空心杯壁（外底 -> 外顶 -> 卷口 -> 内壁 -> 内底）
    rings = [
        (-0.052, 0.044, 0.044),
        (-0.048, 0.046, 0.046),
        ( 0.048, 0.050, 0.050),
        ( 0.053, 0.052, 0.052),  # 卷口外缘
        ( 0.053, 0.048, 0.048),  # 卷口内缘
        ( 0.046, 0.046, 0.046),
        (-0.044, 0.042, 0.042),
    ]
    bm_add_loft(bm, rings, segs=32, exp_xy=1.0, cap_bottom=True, cap_top=True, mat_idx=0)
    # 热茶液面
    bm_add_cylinder(bm, 0.045, 0.045, 0.004, center=(0, 0, 0.036), segs=28, mat_idx=1)
    # 双折叠钛丝手柄
    for dx in (-0.008, 0.008):
        h_pts = [
            (0.049, dx,  0.030),
            (0.078, dx,  0.028),
            (0.082, dx, -0.004),
            (0.076, dx, -0.034),
            (0.047, dx, -0.032),
        ]
        bm_add_tube(bm, h_pts, radii=0.0024, segs=8, mat_idx=0, cap=True)
    # 点焊固定片
    bm_add_rounded_box(bm, (0.005, 0.026, 0.068), center=(0.049, 0, -0.001), bevel=0.001, segs=1, mat_idx=2)
    return create_mesh_obj("FP_Prop_Mug", bm, mat_list=mat_list, parent=parent)


def build_fp_lighter(parent, mats):
    """防风高山打火机 + 独立火苗子节点。"""
    bm = bmesh.new()
    mat_list = [mats["Mat_Orange_Anodized"], mats["Mat_Titanium"], mats["Mat_Webbing_Black"]]
    # 弧形防滑机身
    bm_add_rounded_box(bm, (0.026, 0.015, 0.068), center=(0, 0, 0), bevel=0.004, segs=3, mat_idx=0)
    # 金属防风罩
    bm_add_rounded_box(bm, (0.024, 0.014, 0.020), center=(0, 0, 0.041), bevel=0.002, segs=2, mat_idx=1)
    # 点火压键 & 打火滚轮
    bm_add_rounded_box(bm, (0.010, 0.011, 0.012), center=(-0.007, 0, 0.042), bevel=0.002, segs=2, mat_idx=2)
    bm_add_cylinder(bm, 0.0055, 0.0055, 0.009, center=(0.003, 0, 0.052), rot=(math.pi * 0.5, 0, 0), segs=16, mat_idx=1)
    lighter_obj = create_mesh_obj("FP_Prop_Lighter", bm, mat_list=mat_list, parent=parent)

    # 独立跃动火苗子节点
    bm_f = bmesh.new()
    flame_rings = [
        (0.050, 0.004, 0.004),
        (0.060, 0.011, 0.011),
        (0.074, 0.008, 0.008),
        (0.090, 0.0015, 0.0015),
    ]
    bm_add_loft(bm_f, flame_rings, segs=16, exp_xy=1.0, cap_bottom=True, cap_top=True, mat_idx=0)
    create_mesh_obj("FP_Prop_LighterFlame", bm_f, mat=mats["Mat_Flame"], parent=lighter_obj)
    return lighter_obj


def build_fp_satphone(parent, mats):
    """Garmin inReach 风格高强度卫星通信器。"""
    bm = bmesh.new()
    mat_list = [
        mats["Mat_Orange_Anodized"],  # 0 高可见橙机身
        mats["Mat_Webbing_Black"],    # 1 橡胶防撞边框与按键
        mats["Mat_Sat_Screen"],       # 2 发光背光屏
        mats["Mat_Titanium"],         # 3 顶部挂扣
    ]
    # 主机身 + 黑色防撞侧护条
    bm_add_rounded_box(bm, (0.068, 0.028, 0.126), center=(0, 0, 0), bevel=0.008, segs=3, mat_idx=0)
    bm_add_rounded_box(bm, (0.073, 0.022, 0.106), center=(0, 0.001, -0.004), bevel=0.005, segs=2, mat_idx=1)
    # 屏幕凹框与发光屏（朝 -Y -> Three.js +Z）
    bm_add_rounded_box(bm, (0.054, 0.006, 0.056), center=(0, -0.013, 0.022), bevel=0.002, segs=2, mat_idx=1)
    bm_add_rounded_box(bm, (0.046, 0.004, 0.048), center=(0, -0.0155, 0.022), bevel=0.001, segs=1, mat_idx=2)
    # 方向摇杆与功能按键
    bm_add_cylinder(bm, 0.012, 0.010, 0.006, center=(0, -0.015, -0.026), rot=(math.pi * 0.5, 0, 0), segs=18, mat_idx=1)
    for bx in (-0.019, 0.019):
        bm_add_rounded_box(bm, (0.012, 0.005, 0.010), center=(bx, -0.015, -0.014), bevel=0.002, segs=1, mat_idx=1)
        bm_add_rounded_box(bm, (0.012, 0.005, 0.010), center=(bx, -0.015, -0.038), bevel=0.002, segs=1, mat_idx=1)
    # 螺旋卫星天线
    bm_add_cylinder(bm, 0.0085, 0.0062, 0.105, center=(0.020, 0.002, 0.105), segs=16, mat_idx=1)
    bm_add_ellipsoid(bm, (0.0065, 0.0065, 0.008), center=(0.020, 0.002, 0.158), u_segs=12, v_segs=8, mat_idx=1)
    # 顶部金属挂环
    bm_add_tube(bm, [(-0.018, 0, 0.062), (-0.018, 0, 0.080), (-0.004, 0, 0.080), (-0.004, 0, 0.062)], radii=0.0032, segs=8, mat_idx=3)
    return create_mesh_obj("FP_Prop_SatPhone", bm, mat_list=mat_list, parent=parent)


def build_fp_bandage(parent, mats):
    """无菌医用绷带卷（多层卷边 + 微翘散尾 + 红十字封贴）。"""
    bm = bmesh.new()
    mat_list = [mats["Mat_Gauze_White"], mats["Mat_Med_Red"], mats["Mat_Cardboard"]]
    bm_add_cylinder(bm, 0.036, 0.036, 0.070, center=(0, 0, 0), segs=28, mat_idx=0)
    bm_add_cylinder(bm, 0.014, 0.014, 0.072, center=(0, 0, 0), segs=20, mat_idx=2)
    # 微翘绷带头
    bm_add_rounded_box(bm, (0.004, 0.034, 0.066), center=(0.036, -0.016, 0), rot=(0, 0, -0.26), bevel=0.001, segs=1, mat_idx=0)
    # 红十字封口贴
    bm_add_rounded_box(bm, (0.024, 0.004, 0.008), center=(0, -0.0365, 0), bevel=0.001, segs=1, mat_idx=1)
    bm_add_rounded_box(bm, (0.008, 0.004, 0.024), center=(0, -0.0365, 0), bevel=0.001, segs=1, mat_idx=1)
    return create_mesh_obj("FP_Prop_Bandage", bm, mat_list=mat_list, parent=parent)


def build_fp_tape(parent, mats):
    """银灰编织大力修补胶带卷（内纸芯 + 外胶卷 + 翘起胶带头）。"""
    bm = bmesh.new()
    mat_list = [mats["Mat_Duct_Silver"], mats["Mat_Cardboard"]]
    # 空心厚圆环（放样外圈->顶边->内纸芯->底边）
    rings = [
        (-0.024, 0.050, 0.050),
        ( 0.024, 0.050, 0.050),
        ( 0.024, 0.028, 0.028),
        (-0.024, 0.028, 0.028),
        (-0.024, 0.050, 0.050),
    ]
    bm_add_loft(
        bm, rings, segs=32, exp_xy=1.0, cap_bottom=False, cap_top=False, mat_idx=0,
        ring_mat_fn=lambda j, zm: 1 if j == 2 else 0,
    )
    # 翘起的银灰胶带头
    bm_add_rounded_box(bm, (0.0025, 0.028, 0.046), center=(0.050, -0.014, 0), rot=(0, 0, -0.32), bevel=0.0005, segs=1, mat_idx=0)
    return create_mesh_obj("FP_Prop_Tape", bm, mat_list=mat_list, parent=parent)


# ---------------------------------------------------------------------------
# 棚拍预览与 GLB 导出
# ---------------------------------------------------------------------------
def set_shell_preview_color(mats, rgb):
    m = mats.get("Mat_Shell_Tint")
    if not m or not m.use_nodes:
        return
    mix = m.node_tree.nodes.get("ShellTintMultiply")
    if mix:
        mix.inputs["B"].default_value = (*rgb, 1.0)


def setup_studio(samples=40):
    sc = bpy.context.scene
    sc.render.engine = "BLENDER_EEVEE"
    if hasattr(sc, "eevee") and hasattr(sc.eevee, "taa_render_samples"):
        sc.eevee.taa_render_samples = samples
    sc.render.resolution_x = 1280
    sc.render.resolution_y = 720
    sc.view_settings.view_transform = "AgX"

    world = bpy.data.worlds.new("FPStudioWorld")
    sc.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.09, 0.12, 0.16, 1.0)
        bg.inputs[1].default_value = 0.7

    def add_light(name, kind, energy, loc, rot, color=(1, 1, 1), size=1.0):
        ld = bpy.data.lights.new(name, type=kind)
        ld.energy = energy
        ld.color = color
        if kind == "AREA":
            ld.size = size
        lo = bpy.data.objects.new(name, ld)
        lo.location = Vector(loc)
        lo.rotation_euler = Euler(rot, "XYZ")
        sc.collection.objects.link(lo)
        return lo

    add_light("Key", "AREA", 45, (0.8, -1.0, 0.9), (math.radians(52), 0, math.radians(36)), (1.0, 0.94, 0.86), 1.0)
    add_light("Fill", "AREA", 18, (-0.9, -0.7, 0.4), (math.radians(65), 0, math.radians(-50)), (0.72, 0.85, 1.0), 1.4)
    add_light("Rim", "AREA", 28, (0.0, 1.1, 0.7), (math.radians(-62), 0, math.radians(180)), (0.85, 0.92, 1.0), 1.0)

    cd = bpy.data.cameras.new("PreviewCam")
    cd.lens = 48
    cam = bpy.data.objects.new("PreviewCam", cd)
    sc.collection.objects.link(cam)
    sc.camera = cam
    return cam


def aim(cam, loc, target):
    cam.location = Vector(loc)
    d = Vector(target) - cam.location
    cam.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()


def render_previews(out_dir, parts, cam):
    os.makedirs(out_dir, exist_ok=True)
    saved = {k: (obj.location.copy(), obj.rotation_euler.copy(), obj.hide_render) for k, obj in parts.items()}

    def set_tree_hide(obj, flag):
        obj.hide_render = flag
        obj.hide_viewport = flag
        for ch in obj.children:
            set_tree_hide(ch, flag)

    def hide_all():
        for obj in parts.values():
            set_tree_hide(obj, True)

    def show(*keys):
        for k in keys:
            set_tree_hide(parts[k], False)

    # 使用导出握心原点，直接检查相机方向及指腹侧。
    hide_all()
    show("grip", "pole", "watch")
    aim(cam, (-.32,-.46,.22), (0,-.04,-.015))
    bpy.context.scene.render.filepath = os.path.join(out_dir, "fp_arms_poles.png")
    bpy.ops.render.render(write_still=True)
    aim(cam, (-.32,.195,.06), (0,-.018,0))
    bpy.context.scene.render.filepath = os.path.join(out_dir, "fp_glove_watch_closeup.png")
    bpy.ops.render.render(write_still=True)

    # 2) 全部高精度手持道具陈列图
    hide_all()
    show("map", "bottle", "food", "mug", "lighter", "sat", "bandage", "tape")
    parts["map"].location = (-0.26, 0.0, 0.14)
    parts["map"].rotation_euler = (math.radians(-16), 0, math.radians(10))
    parts["bottle"].location = (0.04, 0.02, 0.12)
    parts["bottle"].rotation_euler = (0, 0, math.radians(-20))
    parts["food"].location = (0.21, 0.0, 0.09)
    parts["food"].rotation_euler = (math.radians(-8), 0, math.radians(-16))
    parts["mug"].location = (0.38, 0.02, 0.09)
    parts["mug"].rotation_euler = (0, 0, math.radians(-28))
    parts["lighter"].location = (-0.24, -0.06, -0.08)
    parts["lighter"].rotation_euler = (0, 0, math.radians(22))
    parts["sat"].location = (-0.08, -0.04, -0.08)
    parts["sat"].rotation_euler = (math.radians(-14), 0, math.radians(8))
    parts["bandage"].location = (0.09, -0.06, -0.09)
    parts["bandage"].rotation_euler = (math.radians(72), 0, math.radians(-15))
    parts["tape"].location = (0.25, -0.06, -0.09)
    parts["tape"].rotation_euler = (math.radians(65), 0, math.radians(24))
    aim(cam, (0.06, -1.08, 0.12), (0.06, 0.0, 0.02))
    bpy.context.scene.render.filepath = os.path.join(out_dir, "fp_props_sheet.png")
    bpy.ops.render.render(write_still=True)

    # 还原绑定原点
    for k, (loc, rot, _) in saved.items():
        parts[k].location = loc
        parts[k].rotation_euler = rot
        set_tree_hide(parts[k], False)


def export_glb(glb_path, root, mats):
    set_shell_preview_color(mats, (1.0, 1.0, 1.0))
    bpy.context.view_layer.update()
    bpy.ops.object.select_all(action="DESELECT")

    def select_tree(obj):
        obj.hide_viewport = False
        obj.hide_render = False
        obj.select_set(True)
        for ch in obj.children:
            select_tree(ch)

    select_tree(root)
    bpy.context.view_layer.objects.active = root
    os.makedirs(os.path.dirname(os.path.abspath(glb_path)), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format="GLB",
        use_selection=True,
        export_apply=False,
        export_yup=True,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=85,
        export_normals=True,
        export_vertex_color="ACTIVE",
        export_texcoords=True,
    )
    size_kb = os.path.getsize(glb_path) / 1024.0
    print(f"[build-fp-viewmodel] Exported GLB -> {glb_path} ({size_kb:.1f} KB)")


def main():
    args = parse_args()
    clear_scene()
    with tempfile.TemporaryDirectory(prefix="aotai_fp_tex_") as tmp_dir:
        tex = generate_textures(tmp_dir)
        mats = build_materials(tex)
        root = make_empty("FP_Viewmodel_Root")
        parts = {
            "armL": build_fp_forearm(1, root, mats),
            "armR": build_fp_forearm(-1, root, mats),
            "grip": build_grip(root, mats),
            "watch": build_watch(root, mats),
            "pole": build_fp_pole(root, mats),
            "map": build_fp_map(root, mats),
            "mapHand": build_map_hand(root, mats),
            "bottle": build_fp_bottle(root, mats),
            "food": build_fp_food(root, mats),
            "mug": build_fp_mug(root, mats),
            "lighter": build_fp_lighter(root, mats),
            "sat": build_fp_satphone(root, mats),
            "bandage": build_fp_bandage(root, mats),
            "tape": build_fp_tape(root, mats),
        }
        if args.out_dir and not args.skip_renders:
            cam = setup_studio(samples=args.samples)
            render_previews(args.out_dir, parts, cam)
        if args.export_glb:
            export_glb(args.export_glb, root, mats)


if __name__ == "__main__":
    main()
