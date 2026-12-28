#!/usr/bin/env python3
"""
《鳌太线 · 归途》Blender 5.x 高写实高山登山者全身建模与 GLB 导出脚本
----------------------------------------------------------------------
严格遵循 public/js/outfit.js 的 13 关节原点契约（总高 2.268 单位，脚底 Z=0，
Blender 朝向 -Y -> glTF/Three.js 朝向 +Z，Y-up），实现无缝替换现有纯代码模型：

关节层级（与 outfit.js 完全一致）：
  Hiker_Root (0, 0, 0)
   ├─ Joint_Upper (0, 0, 1.035)
   │   ├─ Mesh_Jacket           # 高山硬壳冲锋衣（支持 Mat_Shell_Tint 动态染色）
   │   ├─ Joint_Head (0, 0, +0.838)
   │   │   ├─ Mesh_Head         # 防风帽 + 护脸面罩 + 镀膜雪镜 + 头灯机身
   │   │   └─ Mesh_HeadlampLens # 独立发光镜片节点（运行时开关头灯）
   │   ├─ Joint_Bag (0, +0.316, +0.373)
   │   │   ├─ Pack_Light        # ~30L X-Pac 轻装卷口包
   │   │   ├─ Pack_Balanced     # ~55L 标准重装包（含外挂防潮垫、水壶、冰镐）
   │   │   ├─ Pack_Heavy        # ~75L 远征重装包（加厚顶包、外挂急救箱与双水壶）
   │   │   └─ Pack_Harness      # 胸前肩带与腰封（进帐卸包时随 bag 一并隐藏！）
   │   ├─ Joint_Shoulder_L (+0.322, 0, +0.580)
   │   │   ├─ Mesh_UpperArm_L
   │   │   └─ Joint_Elbow_L (0, 0, -0.347)
   │   │       ├─ Mesh_Forearm_L   # 袖口 + 五指高山防风手套
   │   │       └─ Joint_Stick_L (0, -0.033, -0.360)
   │   │           └─ Mesh_Pole_L  # 三节登山杖
   │   └─ Joint_Shoulder_R (-0.322, 0, +0.580)
   │       └─ ... (右侧对称)
   ├─ Joint_Hip_L (+0.132, 0, 1.035)
   │   ├─ Mesh_Thigh_L
   │   └─ Joint_Knee_L (0, 0, -0.470)
   │       ├─ Mesh_Shin_L       # 软壳裤腿 + 高帮防水雪套
   │       └─ Joint_Ankle_L (0, 0, -0.445)
   │           └─ Mesh_Boot_L   # 皮革重装登山靴 + Vibram 锯齿大底
   └─ Joint_Hip_R (-0.132, 0, 1.035)
       └─ ... (右侧对称)

用法示例：
  /opt/homebrew/bin/blender -b --python scripts/v15/build-hiker-character.py -- \\
      --out-dir /path/to/preview --export-glb public/art/hiker-character.glb
"""

import argparse
import math
import os
import sys
import tempfile
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mesh_shading import bake_occlusion


import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector


# ---------------------------------------------------------------------------
# 参数解析
# ---------------------------------------------------------------------------
def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument("--out-dir", default="", help="预览图与 .blend 输出目录")
    p.add_argument("--export-glb", default="", help="导出 GLB 路径（留空则仅出预览图）")
    p.add_argument("--skip-renders", action="store_true", help="跳过预览图渲染")
    p.add_argument("--samples", type=int, default=48, help="EEVEE 采样数")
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


def add_bevel_normals(obj):
    set_smooth(obj, True)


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
    # 必须先填入材质槽再 bm.to_mesh(mesh)，否则 Blender 会把多材质面索引全部归零！
    if mat_list is not None:
        for m in mat_list:
            mesh.materials.append(m)
    elif mat is not None:
        mesh.materials.append(mat)
    if name in ("Mesh_Head", "Mesh_HeadlampLens", "Mesh_Mask"):
        # 一并收窄帽盔、面罩和灯体，保留颈部转轴。
        bmesh.ops.scale(bm, vec=(.80,.82,.82), verts=list(bm.verts))
    elif name.startswith(("Mesh_Thigh", "Mesh_Shin", "Mesh_Boot")):
        bmesh.ops.scale(bm, vec=(.92,.94,1), verts=list(bm.verts))
    bake_occlusion(bm, .075, 16)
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
    segs=28,
    exp_xy=0.86,
    cap_bottom=True,
    cap_top=True,
    mat_idx=0,
    wrinkle_fn=None,
    uv_scale=(1.0, 1.0),
    ring_mat_fn=None,
):
    """
    沿 Z 轴逐圈放样：rings 为列表 [(z, rx, ry, cx, cy), ...]
    支持可选自然布料褶皱函数 wrinkle_fn(angle, t_ring, z) -> radial_scale_delta
    及按圈分配材质 ring_mat_fn(j, z_mid) -> mat_idx（零双层重面锯齿）。
    """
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
            # ang=0 朝 -Y（人物正前方），ang=pi/2 朝 +X
            sx = signed_pow(math.sin(ang), exp_xy)
            sy = -signed_pow(math.cos(ang), exp_xy)
            w = 1.0 + (wrinkle_fn(ang, t, z) if wrinkle_fn else 0.0)
            v = bm.verts.new((cx + rx * sx * w, cy + ry * sy * w, z))
            row.append(v)
        ring_verts.append(row)

    z0, z1 = rings[0][0], rings[-1][0]
    zh = max(1e-4, abs(z1 - z0))
    for j in range(n_rings - 1):
        r0 = ring_verts[j]
        r1 = ring_verts[j + 1]
        v0 = ((rings[j][0] - z0) / zh) * uv_scale[1]
        v1 = ((rings[j + 1][0] - z0) / zh) * uv_scale[1]
        z_mid = 0.5 * (rings[j][0] + rings[j + 1][0])
        f_mat = ring_mat_fn(j, z_mid) if ring_mat_fn else mat_idx
        for i in range(segs):
            ni = (i + 1) % segs
            u0 = (i / segs) * uv_scale[0]
            u1 = ((i + 1) / segs) * uv_scale[0]
            try:
                f = bm.faces.new((r0[i], r0[ni], r1[ni], r1[i]))
                f.material_index = f_mat
                f.smooth = True
                f.loops[0][uv_layer].uv = (u0, v0)
                f.loops[1][uv_layer].uv = (u1, v0)
                f.loops[2][uv_layer].uv = (u1, v1)
                f.loops[3][uv_layer].uv = (u0, v1)
            except ValueError:
                pass

    if cap_bottom and n_rings > 0:
        try:
            f = bm.faces.new(list(reversed(ring_verts[0])))
            f.material_index = ring_mat_fn(0, rings[0][0]) if ring_mat_fn else mat_idx
            f.smooth = True
            for lp in f.loops:
                lp[uv_layer].uv = (0.5 + lp.vert.co.x * 1.5, 0.5 + lp.vert.co.y * 1.5)
        except ValueError:
            pass
    if cap_top and n_rings > 0:
        try:
            f = bm.faces.new(ring_verts[-1])
            f.material_index = ring_mat_fn(n_rings - 2, rings[-1][0]) if ring_mat_fn else mat_idx
            f.smooth = True
            for lp in f.loops:
                lp[uv_layer].uv = (0.5 + lp.vert.co.x * 1.5, 0.5 + lp.vert.co.y * 1.5)
        except ValueError:
            pass
    return ring_verts


def bm_add_tube(bm, pts, radius, segs=10, mat_idx=0, cap=True, radius_fn=None):
    """沿 3D 折线生成平滑管道（拉链、压胶条、肩带、织带、冰镐杆等）。"""
    uv_layer = bm.loops.layers.uv.verify()
    vecs = [Vector(p) for p in pts]
    n = len(vecs)
    if n < 2:
        return
    rings = []
    prev_nrm = None
    acc_len = 0.0
    lens = [0.0]
    for k in range(1, n):
        acc_len += (vecs[k] - vecs[k - 1]).length
        lens.append(acc_len)
    total_len = max(1e-4, acc_len)

    for k, p in enumerate(vecs):
        if k == 0:
            tang = (vecs[1] - vecs[0]).normalized()
        elif k == n - 1:
            tang = (vecs[-1] - vecs[-2]).normalized()
        else:
            tang = (vecs[k + 1] - vecs[k - 1]).normalized()
        if tang.length < 1e-6:
            tang = Vector((0, 0, 1))
        if prev_nrm is None:
            up = Vector((0, 0, 1)) if abs(tang.z) < 0.9 else Vector((1, 0, 0))
            nrm = tang.cross(up).normalized()
        else:
            nrm = (prev_nrm - tang * prev_nrm.dot(tang))
            if nrm.length < 1e-6:
                up = Vector((0, 0, 1)) if abs(tang.z) < 0.9 else Vector((1, 0, 0))
                nrm = tang.cross(up).normalized()
            else:
                nrm.normalize()
        binrm = tang.cross(nrm).normalized()
        prev_nrm = nrm

        t = k / max(1, n - 1)
        r = radius_fn(t) if radius_fn else radius
        if isinstance(r, (tuple, list)):
            rx, ry = r[0], r[1]
        else:
            rx = ry = r
        row = []
        for i in range(segs):
            a = 2.0 * math.pi * i / segs
            offset = nrm * (math.cos(a) * rx) + binrm * (math.sin(a) * ry)
            row.append(bm.verts.new(p + offset))
        rings.append(row)

    for k in range(n - 1):
        r0, r1 = rings[k], rings[k + 1]
        v0, v1 = lens[k] / total_len, lens[k + 1] / total_len
        for i in range(segs):
            ni = (i + 1) % segs
            u0, u1 = i / segs, (i + 1) / segs
            try:
                f = bm.faces.new((r0[i], r0[ni], r1[ni], r1[i]))
                f.material_index = mat_idx
                f.smooth = True
                f.loops[0][uv_layer].uv = (u0, v0)
                f.loops[1][uv_layer].uv = (u1, v0)
                f.loops[2][uv_layer].uv = (u1, v1)
                f.loops[3][uv_layer].uv = (u0, v1)
            except ValueError:
                pass
    if cap:
        try:
            f0 = bm.faces.new(list(reversed(rings[0])))
            f0.material_index = mat_idx
            f1 = bm.faces.new(rings[-1])
            f1.material_index = mat_idx
        except ValueError:
            pass


def bm_add_box(bm, size, center=(0, 0, 0), rot=(0, 0, 0), bevel=0.0, segs=2, mat_idx=0):
    mat = (
        Matrix.Translation(Vector(center))
        @ Euler(rot, "XYZ").to_matrix().to_4x4()
        @ Matrix.Diagonal((size[0], size[1], size[2], 1.0))
    )
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=mat)
    verts = res["verts"]
    edges = list({e for v in verts for e in v.link_edges})
    faces = list({f for v in verts for f in v.link_faces})
    if bevel > 0:
        bmesh.ops.bevel(
            bm,
            geom=edges,
            offset=bevel,
            offset_type="OFFSET",
            segments=segs,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )
        faces = list({f for v in bm.verts for f in v.link_faces if f.material_index == 0})
    # 只给新建面赋材质（记录先前的面集合更稳）
    uv_layer = bm.loops.layers.uv.verify()
    for f in faces:
        if f.is_valid:
            f.material_index = mat_idx
            f.smooth = bevel > 0
            for lp in f.loops:
                lp[uv_layer].uv = (0.5 + lp.vert.co.x, 0.5 + lp.vert.co.z)


def bm_add_rounded_box(bm, size, center=(0, 0, 0), rot=(0, 0, 0), bevel=0.008, segs=2, mat_idx=0):
    """安全版倒角盒：仅对本次新建几何体赋 mat_idx。"""
    before = set(bm.faces)
    mat = (
        Matrix.Translation(Vector(center))
        @ Euler(rot, "XYZ").to_matrix().to_4x4()
        @ Matrix.Diagonal((size[0], size[1], size[2], 1.0))
    )
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=mat)
    verts = res["verts"]
    if bevel > 0:
        edges = list({e for v in verts for e in v.link_edges})
        bmesh.ops.bevel(
            bm,
            geom=edges,
            offset=bevel,
            offset_type="OFFSET",
            segments=segs,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )
    uv_layer = bm.loops.layers.uv.verify()
    for f in bm.faces:
        if f not in before:
            f.material_index = mat_idx
            f.smooth = True
            for lp in f.loops:
                lp[uv_layer].uv = (0.5 + (lp.vert.co.x - center[0]) * 2.0, 0.5 + (lp.vert.co.z - center[2]) * 2.0)


def bm_add_ellipsoid(bm, radii, center=(0, 0, 0), rot=(0, 0, 0), u_segs=20, v_segs=14, mat_idx=0):
    before = set(bm.faces)
    mat = (
        Matrix.Translation(Vector(center))
        @ Euler(rot, "XYZ").to_matrix().to_4x4()
        @ Matrix.Diagonal((radii[0], radii[1], radii[2], 1.0))
    )
    bmesh.ops.create_uvsphere(bm, u_segments=u_segs, v_segments=v_segs, radius=1.0, matrix=mat)
    uv_layer = bm.loops.layers.uv.verify()
    for f in bm.faces:
        if f not in before:
            f.material_index = mat_idx
            f.smooth = True
            for lp in f.loops:
                p = lp.vert.co - Vector(center)
                u = 0.5 + math.atan2(p.y, p.x) / (2.0 * math.pi)
                v = 0.5 + math.asin(max(-1.0, min(1.0, p.z / max(1e-4, radii[2])))) / math.pi
                lp[uv_layer].uv = (u, v)


def bm_add_cylinder(bm, radius_b, radius_t, height, center=(0, 0, 0), rot=(0, 0, 0), segs=18, mat_idx=0, cap=True):
    before = set(bm.faces)
    mat = Matrix.Translation(Vector(center)) @ Euler(rot, "XYZ").to_matrix().to_4x4()
    bmesh.ops.create_cone(
        bm,
        cap_ends=cap,
        cap_tris=False,
        segments=segs,
        radius1=radius_b,
        radius2=radius_t,
        depth=height,
        matrix=mat,
    )
    uv_layer = bm.loops.layers.uv.verify()
    for f in bm.faces:
        if f not in before:
            f.material_index = mat_idx
            f.smooth = True
            for lp in f.loops:
                p = lp.vert.co - Vector(center)
                u = 0.5 + math.atan2(p.y, p.x) / (2.0 * math.pi)
                v = 0.5 + p.z / max(1e-4, height)
                lp[uv_layer].uv = (u, v)


# ---------------------------------------------------------------------------
# 程序化 PBR 纹理生成（写入临时 PNG -> load -> pack，避开 Blender 5.3 pack bug）
# ---------------------------------------------------------------------------
def save_and_pack_image(name, rgba, colorspace="sRGB", tmp_dir=""):
    h, w, _ = rgba.shape
    path = os.path.join(tmp_dir, f"{name}.png")
    # 使用临时 Image 写入磁盘再加载并 pack
    img_tmp = bpy.data.images.new(name + "_tmp", width=w, height=h, alpha=True)
    img_tmp.pixels.foreach_set(rgba.astype(np.float32).ravel())
    img_tmp.filepath_raw = path
    img_tmp.file_format = "PNG"
    img_tmp.save()
    bpy.data.images.remove(img_tmp)

    img = bpy.data.images.load(path, check_existing=False)
    img.name = name
    img.colorspace_settings.name = colorspace
    img.pack()
    return img


def height_to_normal(height_map, strength=2.2):
    """由 [0,1] 高度图计算切线空间法线图 RGBA。"""
    h, w = height_map.shape
    dx = (np.roll(height_map, -1, axis=1) - np.roll(height_map, 1, axis=1)) * strength
    dy = (np.roll(height_map, -1, axis=0) - np.roll(height_map, 1, axis=0)) * strength
    nx = -dx
    ny = -dy
    nz = np.ones_like(dx)
    inv = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    out = np.ones((h, w, 4), dtype=np.float32)
    out[..., 0] = nx * inv * 0.5 + 0.5
    out[..., 1] = ny * inv * 0.5 + 0.5
    out[..., 2] = nz * inv * 0.5 + 0.5
    return out


def generate_textures(tmp_dir):
    tex = {}
    rng = np.random.default_rng(202612)

    # 1) Gore-Tex 3L 高山硬壳微格斜纹面料（中性浅白基础色，供 Three.js color 动态染色！）
    N = 512
    yy, xx = np.mgrid[0:N, 0:N].astype(np.float32)
    # 极细微 3L 防撕裂格纹（各向同性，避免近景产生竖条灯芯绒感）
    grid_x = (np.sin(xx * (2 * math.pi / 16.0)) > 0.90).astype(np.float32)
    grid_y = (np.sin(yy * (2 * math.pi / 16.0)) > 0.90).astype(np.float32)
    ripstop = np.maximum(grid_x, grid_y)
    twill = 0.5 + 0.5 * np.sin((xx + yy) * (2 * math.pi / 4.0))
    # 大尺度柔和布料微褶皱
    fold = (
        0.5
        + 0.24 * np.sin(xx * 2 * math.pi / N * 2.0 + np.sin(yy * 2 * math.pi / N * 2.0) * 1.3)
        + 0.18 * np.cos(yy * 2 * math.pi / N * 3.0 + np.sin(xx * 2 * math.pi / N * 2.0) * 0.9)
    )
    fine = rng.normal(0.0, 0.022, (N, N)).astype(np.float32)
    shell_h = np.clip(0.48 + 0.12 * ripstop + 0.05 * twill + 0.22 * fold + fine, 0.0, 1.0)
    # 浅中性白灰 albedo，使 Three.js 乘上任何冲锋衣配色都明亮高级且有织纹层次
    shell_alb = np.ones((N, N, 4), dtype=np.float32)
    val = np.clip(0.90 + 0.04 * ripstop + 0.04 * (fold - 0.5) + fine * 0.35, 0.80, 0.99)
    shell_alb[..., 0] = val
    shell_alb[..., 1] = val
    shell_alb[..., 2] = val
    shell_rough = np.ones((N, N, 4), dtype=np.float32)
    rv = np.clip(0.56 - 0.06 * ripstop + 0.08 * (1.0 - fold) + fine * 0.4, 0.40, 0.76)
    shell_rough[..., :3] = rv[..., None]

    tex["shell_alb"] = save_and_pack_image("Tex_Hiker_Shell_Alb", shell_alb, "sRGB", tmp_dir)
    tex["shell_nrm"] = save_and_pack_image("Tex_Hiker_Shell_Nrm", height_to_normal(shell_h, 0.95), "Non-Color", tmp_dir)
    tex["shell_rgh"] = save_and_pack_image("Tex_Hiker_Shell_Rgh", shell_rough, "Non-Color", tmp_dir)

    # 2) Cordura 1000D 粗织耐磨防刮面料（护肩/护肘/护膝/雪套/背包加固）
    M = 256
    cy, cx = np.mgrid[0:M, 0:M].astype(np.float32)
    weave = 0.5 + 0.25 * np.sin(cx * 2 * math.pi / 4.0) * np.cos(cy * 2 * math.pi / 4.0)
    weave += 0.20 * np.sin((cx + 2.0) * 2 * math.pi / 4.0) * np.sin((cy + 2.0) * 2 * math.pi / 4.0)
    noise_c = rng.normal(0.0, 0.06, (M, M)).astype(np.float32)
    cord_h = np.clip(weave + noise_c, 0.0, 1.0)
    tex["cordura_nrm"] = save_and_pack_image("Tex_Hiker_Cordura_Nrm", height_to_normal(cord_h, 2.8), "Non-Color", tmp_dir)

    # 3) X-Pac VX21 菱形防撕裂轻量背包纹理
    xy, xx2 = np.mgrid[0:M, 0:M].astype(np.float32)
    d1 = np.abs(np.sin((xx2 + xy) * math.pi / 24.0)) > 0.94
    d2 = np.abs(np.sin((xx2 - xy) * math.pi / 24.0)) > 0.94
    xgrid = np.logical_or(d1, d2).astype(np.float32)
    xpac_h = np.clip(0.35 + 0.45 * xgrid + 0.12 * weave + noise_c * 0.5, 0.0, 1.0)
    xpac_alb = np.ones((M, M, 4), dtype=np.float32)
    # 深灰青色调 + 菱形 X 加强筋微亮
    xpac_alb[..., 0] = np.clip(0.14 + 0.05 * xgrid + noise_c * 0.04, 0, 1)
    xpac_alb[..., 1] = np.clip(0.22 + 0.06 * xgrid + noise_c * 0.04, 0, 1)
    xpac_alb[..., 2] = np.clip(0.28 + 0.07 * xgrid + noise_c * 0.04, 0, 1)
    tex["xpac_alb"] = save_and_pack_image("Tex_Hiker_XPac_Alb", xpac_alb, "sRGB", tmp_dir)
    tex["xpac_nrm"] = save_and_pack_image("Tex_Hiker_XPac_Nrm", height_to_normal(xpac_h, 2.6), "Non-Color", tmp_dir)

    # 4) 登山靴疯马油蜡牛皮纹理
    grain = rng.normal(0.0, 0.10, (M, M)).astype(np.float32)
    # 轻量模糊近似皮革荔枝纹
    grain = (
        grain
        + np.roll(grain, 1, 0)
        + np.roll(grain, -1, 0)
        + np.roll(grain, 1, 1)
        + np.roll(grain, -1, 1)
    ) / 5.0
    scuff = np.clip(0.5 + 0.3 * np.sin(cx * 2 * math.pi / M * 2.0 + cy * 0.04) + grain * 1.4, 0.0, 1.0)
    boot_alb = np.ones((M, M, 4), dtype=np.float32)
    boot_alb[..., 0] = np.clip(0.29 + 0.08 * (scuff - 0.5), 0.16, 0.42)
    boot_alb[..., 1] = np.clip(0.16 + 0.05 * (scuff - 0.5), 0.08, 0.25)
    boot_alb[..., 2] = np.clip(0.095 + 0.03 * (scuff - 0.5), 0.05, 0.16)
    tex["leather_alb"] = save_and_pack_image("Tex_Hiker_Leather_Alb", boot_alb, "sRGB", tmp_dir)
    tex["leather_nrm"] = save_and_pack_image("Tex_Hiker_Leather_Nrm", height_to_normal(scuff, 2.2), "Non-Color", tmp_dir)

    # 5) 滑雪/高山雪镜虹彩镀膜纹理（琥珀金 -> 焰橙 -> 深紫铜）
    gy, gx = np.mgrid[0:M, 0:M].astype(np.float32)
    u = gx / (M - 1)
    v = gy / (M - 1)
    goggle = np.ones((M, M, 4), dtype=np.float32)
    # 上方深铜紫防强光，中部暖橙金镀膜，下方琥珀亮反射
    band = np.clip(v * 1.15 + 0.12 * np.sin(u * math.pi), 0.0, 1.0)
    r = np.interp(band, [0.0, 0.35, 0.72, 1.0], [0.95, 0.98, 0.82, 0.32])
    g = np.interp(band, [0.0, 0.35, 0.72, 1.0], [0.58, 0.42, 0.24, 0.14])
    b = np.interp(band, [0.0, 0.35, 0.72, 1.0], [0.16, 0.10, 0.18, 0.26])
    horizon = .41 + .045*np.sin(18*u) + .023*np.sin(47*u) + .013*np.cos(86*u)
    r = np.where(v<horizon, .21 + .24*v, r)
    g = np.where(v<horizon, .11 + .19*v, g+.16)
    b = np.where(v<horizon, .19 + .24*v, b+.05)
    goggle[..., 0] = r
    goggle[..., 1] = g
    goggle[..., 2] = b
    tex["goggle_alb"] = save_and_pack_image("Tex_Hiker_Goggle_Alb", goggle, "sRGB", tmp_dir)

    # 6) 护脸面罩细密抓绒针织 + 口鼻激光透气孔法线
    rib = 0.5 + 0.30 * np.sin(cx * 2 * math.pi / 5.0) + 0.10 * np.cos(cy * 2 * math.pi / 4.0)
    mask_h = np.clip(rib + noise_c * 0.4, 0.0, 1.0)
    tex["mask_nrm"] = save_and_pack_image("Tex_Hiker_Mask_Nrm", height_to_normal(mask_h, 1.6), "Non-Color", tmp_dir)

    return tex


# ---------------------------------------------------------------------------
# PBR 材质库
# ---------------------------------------------------------------------------
def build_materials(tex, preview_shell_color=(0.84, 0.24, 0.11)):
    mats = {}

    def make_mat(name, base_color, rough=0.65, metal=0.0, alb_tex=None, nrm_tex=None, rgh_tex=None,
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
                # 乘以基础色，使得预览时呈高饱和冲锋衣色；导出 GLB 前将乘色置白以便 Three.js material.color 动态着色！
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

    # 0: 冲锋衣主布料（动态染色目标材质）
    make_mat(
        "Mat_Shell_Tint", preview_shell_color, rough=0.56, metal=0.02,
        alb_tex=tex["shell_alb"], nrm_tex=tex["shell_nrm"], rgh_tex=tex["shell_rgh"],
        nrm_str=0.55, uv_scale=3.2,
    )
    # 1: 深炭灰耐磨 Cordura 拼片（肩部/肘部/下摆加固/护膝/雪套）
    make_mat(
        "Mat_Cordura_Dark", (0.065, 0.082, 0.105), rough=0.72, metal=0.03,
        nrm_tex=tex["cordura_nrm"], nrm_str=1.0, uv_scale=3.8,
    )
    # 2: 中石墨灰软壳裤/拼接布料（提高近景织纹精度，适配第一人称低头特写）
    make_mat(
        "Mat_Softshell_Slate", (0.115, 0.145, 0.185), rough=0.66, metal=0.02,
        nrm_tex=tex["shell_nrm"], nrm_str=0.95, uv_scale=4.2,
    )
    # 3: 织带/防水拉链胶条/哑光黑塑料扣具
    make_mat(
        "Mat_Webbing_Black", (0.035, 0.042, 0.052), rough=0.78, metal=0.04,
        nrm_tex=tex["cordura_nrm"], nrm_str=0.6, uv_scale=5.0,
    )
    # 4: 拉丝合金钢五金（冰镐/登山杖/插扣金属/拉链头）
    make_mat(
        "Mat_Steel_Brushed", (0.64, 0.69, 0.74), rough=0.30, metal=0.88,
    )
    # 5: 户外铜金/古铜扣具与织唛
    make_mat(
        "Mat_Bronze_Accent", (0.72, 0.44, 0.16), rough=0.36, metal=0.72,
    )
    # 6: 3M 高亮银白反光条
    make_mat(
        "Mat_Reflector", (0.88, 0.90, 0.92), rough=0.22, metal=0.45, coat=0.6,
    )
    # 7: 护脸针织抓绒面罩
    make_mat(
        "Mat_FaceMask_Fleece", (0.085, 0.105, 0.130), rough=0.88, metal=0.0,
        nrm_tex=tex["mask_nrm"], nrm_str=0.9, uv_scale=4.5,
    )
    # 8: 高山雪镜弧面镀膜镜片（强金属感 + 清漆高光）
    make_mat(
        "Mat_Goggle_Lens", (1.0, 1.0, 1.0), rough=0.06, metal=0.78,
        alb_tex=tex["goggle_alb"], coat=1.0,
    )
    # 9: 登山靴疯马牛皮
    make_mat(
        "Mat_Boot_Leather", (0.34, 0.18, 0.10), rough=0.62, metal=0.02,
        alb_tex=tex["leather_alb"], nrm_tex=tex["leather_nrm"], nrm_str=0.9, uv_scale=2.2,
    )
    # 10: 登山靴防撞橡胶 / Vibram 锯齿大底
    make_mat(
        "Mat_Rubber_Sole", (0.045, 0.050, 0.058), rough=0.86, metal=0.0,
        nrm_tex=tex["cordura_nrm"], nrm_str=0.75, uv_scale=4.0,
    )
    # 11: 登山手套掌心防滑灰皮
    make_mat(
        "Mat_Glove_Palm", (0.14, 0.15, 0.17), rough=0.74, metal=0.02,
        nrm_tex=tex["leather_nrm"], nrm_str=0.7, uv_scale=3.0,
    )
    # 12: 头灯发光镜片
    make_mat(
        "Mat_Headlamp_Lens", (1.0, 0.92, 0.72), rough=0.12, metal=0.0,
        emit_color=(1.0, 0.88, 0.62), emit_str=3.5,
    )
    # 13: 轻装 X-Pac 菱格面料
    make_mat(
        "Mat_Pack_XPac", (0.18, 0.26, 0.33), rough=0.46, metal=0.06,
        alb_tex=tex["xpac_alb"], nrm_tex=tex["xpac_nrm"], nrm_str=1.0, uv_scale=2.4,
    )
    # 14: 标准登山包深石板蓝灰帆布
    make_mat(
        "Mat_Pack_Balanced", (0.14, 0.21, 0.27), rough=0.72, metal=0.02,
        nrm_tex=tex["cordura_nrm"], nrm_str=0.95, uv_scale=3.2,
    )
    # 15: 重装登山包高原橄榄灰绿帆布
    make_mat(
        "Mat_Pack_Heavy", (0.20, 0.25, 0.16), rough=0.74, metal=0.02,
        nrm_tex=tex["cordura_nrm"], nrm_str=0.95, uv_scale=3.2,
    )
    # 16: 外挂水壶 - 暗橙保温壶
    make_mat("Mat_Bottle_Orange", (0.70, 0.23, 0.08), rough=0.34, metal=0.42, coat=0.35)
    # 17: 外挂水壶 - 冰钢蓝水壶
    make_mat("Mat_Bottle_Blue", (0.24, 0.44, 0.56), rough=0.32, metal=0.45, coat=0.35)
    # 18: 蛋槽防潮垫卷（暖棕/灰青泡沫）
    make_mat(
        "Mat_Foam_Warm", (0.50, 0.30, 0.15), rough=0.88, metal=0.0,
        nrm_tex=tex["cordura_nrm"], nrm_str=0.85, uv_scale=3.0,
    )
    make_mat(
        "Mat_Foam_Slate", (0.30, 0.38, 0.42), rough=0.88, metal=0.0,
        nrm_tex=tex["cordura_nrm"], nrm_str=0.85, uv_scale=3.0,
    )
    # 20: 急救包醒目高山红
    make_mat("Mat_Medkit_Red", (0.72, 0.14, 0.10), rough=0.58, metal=0.02, nrm_tex=tex["shell_nrm"], nrm_str=0.5)
    # 21: 登山杖安全橙点缀
    make_mat("Mat_Pole_Orange", (0.86, 0.28, 0.07), rough=0.36, metal=0.35)
    # 22: 软木握把
    make_mat("Mat_Cork", (0.52, 0.37, 0.22), rough=0.86, metal=0.0, nrm_tex=tex["leather_nrm"], nrm_str=0.8)

    make_mat("Mat_Cheek", (.47,.215,.127), rough=.68)
    make_mat("Mat_Lip", (.18,.055,.033), rough=.73)
    return mats


def attach_materials(obj, mat_list):
    obj.data.materials.clear()
    for m in mat_list:
        obj.data.materials.append(m)


# ---------------------------------------------------------------------------
# 1. 硬壳冲锋衣躯干（不含背包背带，背带放 Pack_Harness 中随卸包隐藏）
# ---------------------------------------------------------------------------
def build_jacket(parent, mats):
    bm = bmesh.new()
    # 材质索引：0=Shell_Tint, 1=Cordura_Dark, 2=Webbing_Black, 3=Steel, 4=Reflector, 5=Softshell, 6=Fleece, 7=Bronze
    mat_list = [
        mats["Mat_Shell_Tint"],
        mats["Mat_Cordura_Dark"],
        mats["Mat_Webbing_Black"],
        mats["Mat_Steel_Brushed"],
        mats["Mat_Reflector"],
        mats["Mat_Softshell_Slate"],
        mats["Mat_FaceMask_Fleece"],
        mats["Mat_Bronze_Accent"],
    ]

    # 主硬壳衣身：单层无重面放样，按圈直接切换下摆(mat=1)与肩部 Cordura 拼片(mat=1)，零锯齿！
    torso_rings = [
        (-0.150, 0.303, 0.214, 0.0,  0.006),   # 下摆底边
        (-0.122, 0.307, 0.219, 0.0,  0.005),   # 下摆拼边分界线
        (-0.095, 0.307, 0.216, 0.0,  0.004),   # 下摆自然垂感
        (-0.015, 0.282, 0.194, 0.0,  0.002),   # 胯上
        ( 0.080, 0.252, 0.172, 0.0,  0.000),   # 干练收腰
        ( 0.106, 0.262, 0.177, 0, 0),
        ( 0.132, 0.252, 0.168, 0, 0),
        ( 0.175, 0.258, 0.170, 0.0, -0.003),   # 肋下
        ( 0.280, 0.280, 0.188, 0.0, -0.008),   # 下胸
        ( 0.400, 0.298, 0.196, 0.0, -0.010),   # 胸廓舒展
        ( 0.515, 0.312, 0.190, 0.0, -0.006),   # 上胸
        ( 0.562, 0.317, 0.182, 0.0, -0.002),   # 肩部 Cordura 双色拼片笔直分缝！
        ( 0.614, 0.318, 0.168, 0.0,  0.002),   # 挺拔肩线
        ( 0.678, 0.238, 0.138, 0.0,  0.006),   # 斜方肌收肩
        ( 0.735, 0.142, 0.122, 0.0,  0.004),   # 利落颈根
    ]

    def jacket_wrinkle(ang, t, z):
        chest = 0.024 * math.exp(-((z - 0.43) / 0.15) ** 2) * max(0.0, math.cos(ang))
        spine = -0.020 * math.exp(-((z - 0.36) / 0.24) ** 2) * max(0.0, -math.cos(ang)) ** 3
        fold = 0.010 * math.sin(z * 24.0 + math.sin(ang * 2.0) * 1.2) * (1.0 - abs(t - 0.35))
        # 腰带上下的斜向堆褶
        tuck = math.exp(-((z-.10)/.21)**2)
        return chest + spine + 2*fold + tuck*(.028*math.cos(7*ang+z*20) + .025*math.sin(4*ang-z*36))

    def torso_mat(j, z_mid):
        if z_mid < -0.122 or z_mid > 0.562:
            return 1
        return 0

    bm_add_loft(
        bm, torso_rings, segs=36, exp_xy=0.84, cap_bottom=True, cap_top=True,
        mat_idx=0, wrinkle_fn=jacket_wrinkle, uv_scale=(2.0, 1.5), ring_mat_fn=torso_mat,
    )

    # 利落防风护颌高领（同样单层按圈切顶边包边）
    collar_rings = [
        (0.700, 0.152, 0.138, 0.0, -0.002),
        (0.765, 0.168, 0.156, 0.0, -0.008),
        (0.836, 0.170, 0.162, 0.0, -0.010),
        (0.858, 0.160, 0.154, 0.0, -0.008),
    ]
    bm_add_loft(
        bm, collar_rings, segs=32, exp_xy=0.88, cap_bottom=False, cap_top=True,
        mat_idx=0, ring_mat_fn=lambda j, zm: 1 if zm > 0.836 else 0,
    )
    # 内领深色抓绒护颈
    fleece_neck = [
        (0.715, 0.132, 0.122, 0.0, -0.004),
        (0.845, 0.144, 0.138, 0.0, -0.006),
    ]
    bm_add_loft(bm, fleece_neck, segs=28, exp_xy=0.90, cap_bottom=False, cap_top=True, mat_idx=6)

    # 中央防水主拉链（紧贴衣身曲线，带金属拉链头与拉绳）
    zip_pts = [
        (0.0, -0.194, -0.140),
        (0.0, -0.200, -0.030),
        (0.0, -0.175,  0.080),
        (0.0, -0.174,  0.180),
        (0.0, -0.197,  0.290),
        (0.0, -0.209,  0.410),
        (0.0, -0.200,  0.525),
        (0.0, -0.172,  0.625),
        (0.0, -0.156,  0.730),
        (0.0, -0.172,  0.845),
    ]
    bm_add_tube(bm, zip_pts, radius=(0.011, 0.005), segs=8, mat_idx=2)
    bm_add_rounded_box(bm, (0.018, 0.012, 0.024), center=(0.0, -0.179, 0.818), bevel=0.003, mat_idx=3)
    bm_add_rounded_box(bm, (0.010, 0.007, 0.038), center=(0.0, -0.184, 0.788), rot=(0.14, 0, 0), bevel=0.002, mat_idx=7)

    # 胸前左右防水拿破仑胸袋压胶拉链 + 侧腰口袋 + 反光条
    for s in (-1, 1):
        bm_add_tube(
            bm,
            [
                (s * 0.075, -0.206, 0.355),
                (s * 0.112, -0.204, 0.430),
                (s * 0.148, -0.188, 0.505),
            ],
            radius=(0.0085, 0.0045),
            segs=8,
            mat_idx=2,
        )
        bm_add_rounded_box(bm, (0.013, 0.010, 0.018), center=(s * 0.146, -0.194, 0.498), bevel=0.002, mat_idx=3)
        # 胸口深灰织物贴片 + 3M 银白反光条
        bm_add_rounded_box(bm, (0.064, 0.010, 0.022), center=(s * 0.178, -0.174, 0.542), rot=(0, 0, -s * 0.28), bevel=0.003, mat_idx=1)
        bm_add_rounded_box(bm, (0.050, 0.010, 0.010), center=(s * 0.180, -0.179, 0.542), rot=(0, 0, -s * 0.28), bevel=0.002, mat_idx=4)
        # 侧腰插手拉链
        bm_add_tube(
            bm,
            [
                (s * 0.200, -0.132, 0.020),
                (s * 0.214, -0.114, 0.120),
                (s * 0.224, -0.106, 0.220),
            ],
            radius=(0.008, 0.0045),
            segs=8,
            mat_idx=2,
        )
        bm_add_ellipsoid(bm, (0.013, 0.013, 0.016), center=(s * 0.292, -0.022, -0.132), mat_idx=2)

    # 左胸户外山峰铜色织唛徽章
    bm_add_rounded_box(bm, (0.054, 0.008, 0.028), center=(0.102, -0.196, 0.542), rot=(0.12, 0, -0.18), bevel=0.002, mat_idx=7)

    # 后背中央竖向反光安全条
    bm_add_rounded_box(bm, (0.016, 0.009, 0.125), center=(0.0, 0.194, 0.535), rot=(-0.12, 0, 0), bevel=0.002, mat_idx=4)

    # 冲锋衣前摆短、后摆长，屈髋时前侧露出裤腰，补齐两腿之间的裆部。
    for v in bm.verts:
        if v.co.z < .06:
            front = min(1,max(0,.5-v.co.y*3))
            v.co.z += (.06-v.co.z)*(.36+.31*front)
            v.co.x *= .94
            v.co.y *= .96
        if v.co.z > .68:
            v.co.z -= .043*min(1,(v.co.z-.68)/.12)
    bm_add_loft(bm,[(-.143,.164,.099),(-.118,.227,.125),(-.060,.257,.152),
                    (.012,.256,.151),(.064,.239,.146)],segs=28,exp_xy=.76,mat_idx=5)
    return create_mesh_obj("Mesh_Jacket", bm, mat_list=mat_list, parent=parent)


# ---------------------------------------------------------------------------
# 2. 头部：立体防风帽 + 护脸抓绒面罩 + 镀膜雪镜 + 专业头灯
# ---------------------------------------------------------------------------
def build_head(parent, mats):
    bm = bmesh.new()
    # 0=Shell_Tint, 1=Cordura_Dark, 2=Webbing_Black, 3=Steel, 4=FleeceMask, 5=GoggleLens, 6=Bronze, 7=Reflector
    mat_list = [
        mats["Mat_Shell_Tint"],
        mats["Mat_Cordura_Dark"],
        mats["Mat_Webbing_Black"],
        mats["Mat_Steel_Brushed"],
        mats["Mat_FaceMask_Fleece"],
        mats["Mat_Goggle_Lens"],
        mats["Mat_Bronze_Accent"],
        mats["Mat_Reflector"],
    ]

    # 立体硬壳防风帽兜（贴合真实人体头型，收窄下颌与太阳穴，硬挺前帽檐）
    hood_rings = [
        (-0.065, 0.156, 0.146, 0.0,  0.024),   # 颈根连帽处
        (-0.005, 0.174, 0.172, 0.0,  0.028),   # 下颌侧
        ( 0.068, 0.178, 0.190, 0.0,  0.024),   # 耳侧
        ( 0.155, 0.192, 0.208, 0.0,  0.018),   # 太阳穴与后脑最饱满
        ( 0.242, 0.192, 0.212, 0.0,  0.010),   # 额顶
        ( 0.310, 0.168, 0.186, 0.0,  0.006),   # 颅顶收弧
        ( 0.360, 0.112, 0.124, 0.0,  0.012),
        ( 0.386, 0.048, 0.052, 0.0,  0.015),
        ( 0.392, 0.008, 0.010, 0.0,  0.015),
    ]

    def hood_wrinkle(ang, t, z):
        # 前额硬挺防风帽檐自然前探
        visor = 0.085 * math.exp(-((z - 0.270) / 0.050) ** 2) * max(0.0, math.cos(ang)) ** 2
        rear = 0.018 * math.sin(z * 28.0) * max(0.0, -math.cos(ang))
        return visor + rear

    bm_add_loft(bm, hood_rings, segs=36, exp_xy=0.93, cap_bottom=True, cap_top=True, mat_idx=0, wrinkle_fn=hood_wrinkle, uv_scale=(1.8, 1.4))

    # 硬挺前额防风帽檐加厚护边（精准收进太阳穴，不悬空露头）
    visor_pts = []
    for i in range(17):
        a = -math.pi * 0.34 + (math.pi * 0.68) * i / 16.0
        x = math.sin(a) * 0.180
        y = -0.214 * math.cos(a) + 0.002
        z = 0.278 - 0.038 * (math.sin(a) ** 2)
        visor_pts.append((x, y, z))
    bm_add_tube(bm, visor_pts, radius=(0.009, 0.012), segs=10, mat_idx=1)

    # 帽口左右收紧包边 + 抽绳猪鼻扣
    for s in (-1, 1):
        bm_add_tube(
            bm,
            [
                (s * 0.122, -0.150, 0.005),
                (s * 0.156, -0.138, 0.095),
                (s * 0.172, -0.130, 0.182),
                (s * 0.158, -0.162, 0.252),
            ],
            radius=0.012,
            segs=10,
            mat_idx=1,
        )
        bm_add_cylinder(bm, 0.010, 0.010, 0.020, center=(s * 0.128, -0.162, 0.012), rot=(0.2, s * 0.4, 0), segs=10, mat_idx=2)

    # 后脑帽兜体积调节魔术贴袢 + 反光点
    bm_add_rounded_box(bm, (0.040, 0.014, 0.068), center=(0.0, 0.222, 0.175), rot=(-0.15, 0, 0), bevel=0.003, mat_idx=1)
    bm_add_rounded_box(bm, (0.030, 0.008, 0.012), center=(0.0, 0.230, 0.188), bevel=0.002, mat_idx=7)

    # 内侧深色阴影衬里
    bm_add_ellipsoid(bm, (0.148, 0.132, 0.182), center=(0.0, -0.068, 0.125), u_segs=24, v_segs=16, mat_idx=2)

    # 独立面罩在进食时收至下颌，露出嘴部。
    hood = bm
    bm = bmesh.new()
    # 护脸高领针织抓绒面罩（收紧下颌弧度，利落立体鼻梁）
    mask_rings = [
        (-0.042, 0.089, 0.087, 0.0, -0.105),
        ( 0.012, 0.117, 0.110, 0.0, -0.114),
        ( 0.068, 0.142, 0.116, 0.0, -0.124),
        ( 0.112, 0.132, 0.104, 0.0, -0.128),
        ( 0.132, 0.106, 0.086, 0.0, -0.124),
    ]

    def mask_shape(ang, t, z):
        # 立体鼻梁隆起 + 下巴自然收尖
        nose = 0.12 * math.exp(-((z - 0.102) / 0.026) ** 2) * (max(0.0, math.cos(ang)) ** 5)
        chin = 0.05 * math.exp(-((z - 0.018) / 0.028) ** 2) * (max(0.0, math.cos(ang)) ** 3)
        return nose + chin

    bm_add_loft(bm, mask_rings, segs=32, exp_xy=0.88, cap_bottom=True, cap_top=True, mat_idx=4, wrinkle_fn=mask_shape, uv_scale=(2.0, 1.5))
    # 面罩鼻翼上方压胶定型条
    bm_add_tube(
        bm,
        [(-0.110, -0.185, 0.082), (-0.048, -0.228, 0.098), (0.0, -0.244, 0.112), (0.048, -0.228, 0.098), (0.110, -0.185, 0.082)],
        radius=0.0055,
        segs=8,
        mat_idx=1,
    )
    # 口鼻处透气微孔网格（深黑嵌孔）
    for row_z in (0.044, 0.060, 0.076):
        for col_x in (-0.032, -0.016, 0.0, 0.016, 0.032):
            bm_add_ellipsoid(bm, (0.004, 0.0025, 0.004), center=(col_x, -0.247 + col_x**2 * 3.6, row_z), u_segs=8, v_segs=6, mat_idx=2)

    create_mesh_obj("Mesh_Mask",bm,mat_list=mat_list,parent=parent)
    bm = hood
    mat_list.extend([mats["Mat_Cheek"],mats["Mat_Lip"]])
    bm_add_loft(bm,[(-.015,.050,.047,0,-.144),(.006,.077,.065,0,-.149),
                    (.047,.097,.071,0,-.153),(.085,.110,.072,0,-.149),
                    (.143,.116,.074,0,-.148)],segs=24,mat_idx=8)
    bm_add_ellipsoid(bm,(.021,.019,.026),center=(0,-.217,.096),mat_idx=8)
    bm_add_tube(bm,[(-.037,-.216,.044),(0,-.225,.046),(.037,-.216,.044)],radius=.0045,mat_idx=9)
    # 镜片下缘沿鼻梁抬升，两侧贴太阳穴，镜框和镜片用同一曲率。
    for frame in (True, False):
        uv = bm.loops.layers.uv.verify()
        rows = []
        for j in range(9):
            row = []
            v = j / 8
            for i in range(33):
                u = i/16 - 1
                x = u * (.178 if frame else .165)
                edge = (1 - .68*abs(u)**6)**.5
                nose = .046*math.exp(-(x/.038)**2)
                z = .169 + (v-.5)*(.132 if frame else .111)*edge + nose*(1-v)**2
                y = -.278 + 3.35*x*x + .035*(v-.5)**2 + (.010 if frame else 0)
                row.append(bm.verts.new((x,y,z)))
            rows.append(row)
        for j in range(8):
            for i in range(32):
                face = bm.faces.new((rows[j][i],rows[j][i+1],rows[j+1][i+1],rows[j+1][i]))
                face.material_index = 1 if frame else 5
                for lp,(x,y) in zip(face.loops,[(i,j),(i+1,j),(i+1,j+1),(i,j+1)]):
                    lp[uv].uv = (x/32,y/8)
        if frame:
            for edge in (rows[0],rows[-1],[row[0] for row in rows],[row[-1] for row in rows]):
                bm_add_tube(bm,[tuple(v.co) for v in edge],radius=.010,segs=8,mat_idx=1)

    # 3) 雪镜绕头弹性编织宽镜带
    strap_rings = [
        (0.145, 0.198, 0.214, 0.0, 0.012),
        (0.200, 0.199, 0.216, 0.0, 0.010),
    ]
    bm_add_loft(bm, strap_rings, segs=36, exp_xy=0.93, cap_bottom=False, cap_top=False, mat_idx=2)
    for s in (-1, 1):
        bm_add_rounded_box(bm, (0.020, 0.046, 0.050), center=(s * 0.185, -0.105, 0.174), rot=(0, 0, s * 0.28), bevel=0.004, mat_idx=2)
        bm_add_rounded_box(bm, (0.012, 0.028, 0.022), center=(s * 0.198, -0.015, 0.174), bevel=0.003, mat_idx=6)

    # 专业高山头灯 —— 额头灯体 + 金属灯框 + 顶带 + 后脑电池盒
    hl_band = [
        (0.244, 0.196, 0.217, 0.0, 0.008),
        (0.274, 0.194, 0.214, 0.0, 0.007),
    ]
    bm_add_loft(bm, hl_band, segs=36, exp_xy=0.93, cap_bottom=False, cap_top=False, mat_idx=1)
    bm_add_tube(
        bm,
        [
            (0.0, -0.206, 0.268),
            (0.0, -0.142, 0.342),
            (0.0, -0.012, 0.394),
            (0.0,  0.128, 0.360),
            (0.0,  0.208, 0.262),
        ],
        radius=(0.016, 0.005),
        segs=8,
        mat_idx=1,
    )
    bm_add_rounded_box(bm, (0.082, 0.032, 0.052), center=(0.0, 0.226, 0.260), rot=(-0.12, 0, 0), bevel=0.006, mat_idx=2)
    bm_add_rounded_box(bm, (0.040, 0.008, 0.012), center=(0.0, 0.242, 0.260), bevel=0.002, mat_idx=6)
    bm_add_rounded_box(bm, (0.118, 0.056, 0.066), center=(0.0, -0.228, 0.258), rot=(0.12, 0, 0), bevel=0.009, mat_idx=2)
    bm_add_rounded_box(bm, (0.090, 0.016, 0.046), center=(0.0, -0.256, 0.256), rot=(0.12, 0, 0), bevel=0.004, mat_idx=3)
    bm_add_rounded_box(bm, (0.028, 0.020, 0.010), center=(0.0, -0.232, 0.294), bevel=0.003, mat_idx=6)

    obj = create_mesh_obj("Mesh_Head", bm, mat_list=mat_list, parent=parent)

    # 镜片本地原点就是光源，保留与头部相同的缩放比例。
    bm_lens = bmesh.new()
    bm_add_rounded_box(bm_lens, (0.072, 0.014, 0.034), center=(0, 0, 0), rot=(0.12, 0, 0), bevel=0.004, mat_idx=0)
    lens_obj = create_mesh_obj("Mesh_HeadlampLens", bm_lens, mat=mats["Mat_Headlamp_Lens"],
                               parent=parent, loc=(0, -.264*.82, .254*.82))
    return obj, lens_obj


# ---------------------------------------------------------------------------
# 3. 背包背带与腰封（挂在 Joint_Bag 下，进帐卸包时自动隐藏！）
# ---------------------------------------------------------------------------
def build_pack_harness(parent, mats):
    """坐标相对于 Joint_Bag (0, +0.316, +0.373)，回到躯干空间需 y - 0.316, z - 0.373。"""
    bm = bmesh.new()
    mat_list = [
        mats["Mat_Cordura_Dark"],
        mats["Mat_Webbing_Black"],
        mats["Mat_Steel_Brushed"],
        mats["Mat_Bronze_Accent"],
        mats["Mat_Reflector"],
    ]
    oy, oz = -0.316, -0.373

    # 加厚缓冲人体工学双肩带（清晰贴合于冲锋衣外表面，零穿模）
    for s in (-1, 1):
        strap_pts = [
            (s * 0.165, 0.205 + oy, 0.560 + oz),
            (s * 0.205, 0.100 + oy, 0.680 + oz),
            (s * 0.208, -0.020 + oy, 0.695 + oz),
            (s * 0.194, -0.158 + oy, 0.608 + oz),
            (s * 0.170, -0.208 + oy, 0.480 + oz),
            (s * 0.166, -0.212 + oy, 0.340 + oz),
            (s * 0.204, -0.175 + oy, 0.210 + oz),
            (s * 0.265, -0.055 + oy, 0.130 + oz),
            (s * 0.235,  0.140 + oy, 0.115 + oz),
        ]
        bm_add_tube(bm, strap_pts, radius=(0.042, 0.016), segs=10, mat_idx=0)
        bm_add_rounded_box(bm, (0.054, 0.012, 0.016), center=(s * 0.172, -0.226 + oy, 0.478 + oz), bevel=0.002, mat_idx=4)
        bm_add_rounded_box(bm, (0.030, 0.016, 0.022), center=(s * 0.168, -0.224 + oy, 0.378 + oz), bevel=0.003, mat_idx=2)

    # 胸扣横织带 + 快拆卡扣（含橙铜紧急求生口哨扣）
    bm_add_tube(
        bm,
        [(-0.168, -0.220 + oy, 0.422 + oz), (0.0, -0.230 + oy, 0.422 + oz), (0.168, -0.220 + oy, 0.422 + oz)],
        radius=(0.013, 0.008),
        segs=8,
        mat_idx=1,
    )
    bm_add_rounded_box(bm, (0.054, 0.022, 0.034), center=(-0.018, -0.234 + oy, 0.422 + oz), bevel=0.004, mat_idx=1)
    bm_add_rounded_box(bm, (0.018, 0.024, 0.024), center=(0.016, -0.236 + oy, 0.422 + oz), bevel=0.003, mat_idx=3)

    # 加厚腰封环绕 + 腹部快拆插扣 + 两侧腰封拉链小袋
    belt_rings = [
        (0.058 + oz, 0.278, 0.194, 0.0, 0.002 + oy),
        (0.156 + oz, 0.272, 0.186, 0.0, 0.000 + oy),
    ]
    bm_add_loft(bm, belt_rings, segs=32, exp_xy=0.84, cap_bottom=True, cap_top=True, mat_idx=0)
    bm_add_rounded_box(bm, (0.106, 0.034, 0.072), center=(0.0, -0.196 + oy, 0.108 + oz), bevel=0.006, mat_idx=1)
    bm_add_rounded_box(bm, (0.046, 0.016, 0.030), center=(0.0, -0.214 + oy, 0.108 + oz), bevel=0.003, mat_idx=2)
    for s in (-1, 1):
        bm_add_rounded_box(bm, (0.064, 0.142, 0.088), center=(s * 0.282, -0.025 + oy, 0.108 + oz), bevel=0.014, mat_idx=0)
        bm_add_tube(
            bm,
            [(s * 0.314, -0.082 + oy, 0.132 + oz), (s * 0.314, 0.036 + oy, 0.132 + oz)],
            radius=0.006,
            segs=6,
            mat_idx=1,
        )

    return create_mesh_obj("Pack_Harness", bm, mat_list=mat_list, parent=parent)


# ---------------------------------------------------------------------------
# 4. 轻 / 中 / 重 三档专业高山登山包（坐标相对 Joint_Bag，主体向 +Y 背后展开）
# ---------------------------------------------------------------------------
def build_pack_variant(variant, parent, mats):
    bm = bmesh.new()
    # 0=PackMain, 1=Cordura_Dark, 2=Webbing, 3=Steel, 4=Bronze, 5=Reflector,
    # 6=BottleOrange, 7=BottleBlue, 8=FoamWarm, 9=FoamSlate, 10=MedkitRed
    main_mat = {
        "light": mats["Mat_Pack_XPac"],
        "balanced": mats["Mat_Pack_Balanced"],
        "heavy": mats["Mat_Pack_Heavy"],
    }[variant]
    mat_list = [
        main_mat,
        mats["Mat_Cordura_Dark"],
        mats["Mat_Webbing_Black"],
        mats["Mat_Steel_Brushed"],
        mats["Mat_Bronze_Accent"],
        mats["Mat_Reflector"],
        mats["Mat_Bottle_Orange"],
        mats["Mat_Bottle_Blue"],
        mats["Mat_Foam_Warm"],
        mats["Mat_Foam_Slate"],
        mats["Mat_Medkit_Red"],
    ]

    light = variant == "light"
    heavy = variant == "heavy"
    h_top = 0.255 if light else (0.385 if heavy else 0.345)
    w_scl = 0.88 if light else (1.08 if heavy else 1.00)
    d_scl = 0.78 if light else (1.14 if heavy else 1.00)

    # 主包体（流畅超椭圆 + 底部耐磨加强底 + 饱满折痕）
    body_rings = [
        (-0.350, 0.175 * w_scl, 0.108 * d_scl, 0.0,  0.008),
        (-0.295, 0.232 * w_scl, 0.145 * d_scl, 0.0,  0.014),
        (-0.180, 0.244 * w_scl, 0.168 * d_scl, 0.0,  0.018),
        (-0.020, 0.238 * w_scl, 0.164 * d_scl, 0.0,  0.016),
        ( 0.120, 0.248 * w_scl, 0.172 * d_scl, 0.0,  0.014),
        (h_top - 0.055, 0.242 * w_scl, 0.166 * d_scl, 0.0, 0.010),
        (h_top,         0.195 * w_scl, 0.132 * d_scl, 0.0, 0.004),
    ]

    def pack_bulge(ang, t, z):
        # 贴背一侧（-Y，cos>0）略扁平，外侧（+Y，cos<0）饱满
        back_flat = -0.10 * max(0.0, math.cos(ang))
        crease = 0.016 * math.sin(z * 22.0) * (1.0 - abs(t - 0.5))
        return back_flat + crease

    bm_add_loft(bm, body_rings, segs=28, exp_xy=0.58, cap_bottom=True, cap_top=True, mat_idx=0, wrinkle_fn=pack_bulge, uv_scale=(2.0, 2.0))

    # 底部耐磨深炭灰防磨包底
    base_rings = [
        (-0.356, 0.178 * w_scl, 0.111 * d_scl, 0.0, 0.008),
        (-0.265, 0.238 * w_scl, 0.150 * d_scl, 0.0, 0.015),
    ]
    bm_add_loft(bm, base_rings, segs=28, exp_xy=0.58, cap_bottom=True, cap_top=False, mat_idx=1)

    if light:
        # 轻装包标志性卷口封顶 + 顶部 Y 型压带与金属钩扣
        roll_top = [
            (h_top - 0.015, 0.205 * w_scl, 0.115 * d_scl, 0.0, 0.005),
            (h_top + 0.055, 0.210 * w_scl, 0.082 * d_scl, 0.0, 0.002),
            (h_top + 0.088, 0.198 * w_scl, 0.048 * d_scl, 0.0, 0.000),
        ]
        bm_add_loft(bm, roll_top, segs=24, exp_xy=0.52, cap_bottom=False, cap_top=True, mat_idx=1)
        # 顶口卷轴收紧织带
        bm_add_tube(bm, [(-0.18, 0.0, h_top + 0.082), (0.0, 0.06, h_top + 0.095), (0.18, 0.0, h_top + 0.082)], radius=0.013, segs=8, mat_idx=2)
    else:
        # 标准/重装包独立大顶包（带弧度覆盖主包顶部 + 顶包拉链）
        lid_h = h_top + (0.095 if heavy else 0.072)
        lid_rings = [
            (h_top - 0.085, 0.242 * w_scl, 0.168 * d_scl, 0.0, 0.018),
            (h_top - 0.025, 0.258 * w_scl, 0.190 * d_scl, 0.0, 0.022),
            (h_top + 0.045, 0.244 * w_scl, 0.172 * d_scl, 0.0, 0.018),
            (lid_h,         0.178 * w_scl, 0.120 * d_scl, 0.0, 0.010),
        ]
        bm_add_loft(bm, lid_rings, segs=28, exp_xy=0.58, cap_bottom=True, cap_top=True, mat_idx=1)
        # 顶包户外古铜色织唛标
        bm_add_rounded_box(bm, (0.092, 0.012, 0.052), center=(0.0, 0.196 * d_scl + 0.022, h_top + 0.005), bevel=0.003, mat_idx=4)

    # 外袋沿包体弧度收底，袋口滚边向上倾斜。
    back_y = 0.168*d_scl+.018
    bm_add_loft(bm,[(z,w*w_scl,d*d_scl,0,back_y-.014) for z,w,d in [
        (-.245,.102,.017),(-.211,.143,.036),(-.115,.166,.051),(.062,.162,.043),
        (.105,.148,.035),(.117,.139,.028)]],segs=24,exp_xy=.68,mat_idx=1)
    bm_add_tube(bm,[(-.14,back_y,.078),(-.09,back_y+.021,.094),(0,back_y+.026,.106),
                    (.09,back_y+.021,.094),(.14,back_y,.078)],radius=.007,segs=8,mat_idx=2)
    # 两条纵向压缩织带 + 快拆卡扣 + 弹性交叉收紧绳
    for s in (-1, 1):
        sx = s * 0.132 * w_scl
        bm_add_tube(
            bm,
            [
                (sx, back_y - 0.02, h_top + (0.06 if not light else 0.04)),
                (sx, back_y + 0.026, h_top - 0.04),
                (sx, back_y + 0.032, 0.10),
                (sx, back_y + 0.022, -0.24),
            ],
            radius=(0.014, 0.007),
            segs=8,
            mat_idx=2,
        )
        # 织带插扣与金属调节环
        bm_add_rounded_box(bm, (0.048, 0.022, 0.054), center=(sx, back_y + 0.034, 0.135), bevel=0.004, mat_idx=2)
        bm_add_rounded_box(bm, (0.036, 0.012, 0.012), center=(sx, back_y + 0.044, 0.148), bevel=0.002, mat_idx=3)
        # 侧面反光条
        bm_add_rounded_box(bm, (0.018, 0.020, 0.088), center=(s * 0.215 * w_scl, back_y - 0.035, 0.02), rot=(0, 0, s * 0.35), bevel=0.003, mat_idx=5)
        # 两侧弹力水壶侧袋
        bm_add_ellipsoid(bm, (0.068 * w_scl, 0.112 * d_scl, 0.125), center=(s * 0.242 * w_scl, 0.015, -0.175), mat_idx=1)

    # 顶包正面的弧形拉链、两侧压带和双峰织标。
    if not light:
        bm_add_tube(bm,[(-.214*w_scl,back_y-.030,h_top-.047),(-.164*w_scl,back_y+.010,h_top-.051),
                        (0,back_y+.027,h_top-.065),(.164*w_scl,back_y+.010,h_top-.051),
                        (.214*w_scl,back_y-.030,h_top-.047)],radius=.007,segs=7,mat_idx=2)
        bm_add_tube(bm,[(-.034,back_y+.040,h_top-.011),(-.008,back_y+.040,h_top+.018),
                        (.012,back_y+.040,h_top-.010),(.025,back_y+.040,h_top+.004),
                        (.036,back_y+.040,h_top-.011)],radius=.004,segs=6,mat_idx=2)
    # 后侧弹性 Z 字束物绳
    bm_add_tube(
        bm,
        [
            (-0.11 * w_scl, back_y + 0.032,  0.00),
            ( 0.11 * w_scl, back_y + 0.048, -0.08),
            (-0.11 * w_scl, back_y + 0.046, -0.16),
            ( 0.10 * w_scl, back_y + 0.030, -0.23),
        ],
        radius=0.008,
        segs=8,
        mat_idx=4 if light else 2,
    )

    # 标准 & 重装专属外挂装备
    if not light:
        # 两侧外挂金属保温壶（左橙右冰蓝）
        for s in (-1, 1):
            bx = s * (0.268 * w_scl)
            bm_add_cylinder(bm, 0.054, 0.056, 0.215, center=(bx, 0.022, -0.042), segs=16, mat_idx=6 if s < 0 else 7)
            bm_add_cylinder(bm, 0.044, 0.040, 0.042, center=(bx, 0.022,  0.084), segs=14, mat_idx=2)

        # 外挂蛋槽防潮垫卷（标准挂底部，重装挂顶部后方）
        rz = (h_top + 0.025) if heavy else -0.320
        ry = (0.265 if heavy else 0.155)
        rr = 0.095 if heavy else 0.084
        foam_idx = 9 if heavy else 8
        bm_add_cylinder(bm, rr, rr, 0.68, center=(0.0, ry, rz), rot=(0, math.pi / 2, 0), segs=22, mat_idx=foam_idx)
        # 卷芯层次与两条捆扎织带
        for s in (-1, 1):
            bm_add_cylinder(bm, rr + 0.006, rr + 0.006, 0.034, center=(s * 0.20, ry, rz), rot=(0, math.pi / 2, 0), segs=20, mat_idx=2)
            bm_add_cylinder(bm, rr * 0.65, rr * 0.65, 0.012, center=(s * 0.342, ry, rz), rot=(0, math.pi / 2, 0), segs=16, mat_idx=1)

        # 侧挂专业高山冰镐（拉丝钢镐头 + 弯曲钢杆 + 底部镐尖）
        px0 = 0.175 * w_scl
        py0 = back_y + 0.045
        bm_add_tube(bm, [(px0, py0, -0.28), (px0 + 0.075, py0 - 0.018, 0.295)], radius=0.014, segs=10, mat_idx=3)
        bm_add_tube(bm, [(px0, py0, -0.28), (px0 + 0.015, py0 - 0.004, -0.17)], radius=0.020, segs=10, mat_idx=2)
        bm_add_tube(
            bm,
            [
                (px0 - 0.030, py0 - 0.018, 0.312),
                (px0 + 0.075, py0 - 0.018, 0.300),
                (px0 + 0.195, py0 - 0.022, 0.222),
            ],
            radius=(0.020, 0.009),
            segs=8,
            mat_idx=3,
        )
        # 冰镐固定织带扣
        bm_add_rounded_box(bm, (0.048, 0.024, 0.048), center=(px0 + 0.045, py0 - 0.008, 0.04), bevel=0.004, mat_idx=4)

    if heavy:
        # 重装底部外挂硬壳红十字应急包
        bm_add_rounded_box(bm, (0.285, 0.115, 0.165), center=(0.0, back_y + 0.045, -0.285), bevel=0.018, segs=3, mat_idx=10)
        bm_add_rounded_box(bm, (0.088, 0.012, 0.024), center=(0.0, back_y + 0.104, -0.285), bevel=0.002, mat_idx=5)
        bm_add_rounded_box(bm, (0.024, 0.012, 0.088), center=(0.0, back_y + 0.104, -0.285), bevel=0.002, mat_idx=5)

    name = {"light": "Pack_Light", "balanced": "Pack_Balanced", "heavy": "Pack_Heavy"}[variant]
    return create_mesh_obj(name, bm, mat_list=mat_list, parent=parent)


# ---------------------------------------------------------------------------
# 5. 双臂（立体冲锋衣袖 + 五指高山防风手套）与登山杖
# ---------------------------------------------------------------------------
def build_arm(side, upper_joint, mats):
    """side = +1 左臂(+X), -1 右臂(-X)。原点严格对齐 outfit.js。"""
    suf = "L" if side > 0 else "R"
    shoulder = make_empty(f"Joint_Shoulder_{suf}", (0.322 * side, 0.0, 0.580), parent=upper_joint)

    # --- 大臂袖筒 ---
    bm_u = bmesh.new()
    mat_arm = [
        mats["Mat_Shell_Tint"],
        mats["Mat_Cordura_Dark"],
        mats["Mat_Webbing_Black"],
        mats["Mat_Reflector"],
        mats["Mat_Glove_Palm"],
        mats["Mat_Bronze_Accent"],
    ]
    def sleeve_fold(a,t,z):
        return (.027*math.cos(5*a+z*19) + .042*math.sin(3*a-z*48)) * math.sin(t*math.pi)
    upper_rings = [
        (-0.372, 0.078, 0.080, 0.0,  0.000),   # 肘关节球窝重叠端
        (-0.305, 0.090, 0.098, 0.0,  0.008),
        (-0.286, 0.097, 0.103, 0, .006),
        (-0.262, 0.090, 0.096, 0, .006),
        (-0.235, 0.095, 0.104, 0.0,  0.004),
        (-0.180, 0.103, 0.107, 0.0,  0.001),   # 反光环下界
        (-0.154, 0.106, 0.110, 0.0,  0.000),   # 反光环上界
        (-0.120, 0.108, 0.114, 0.0, -0.002),   # 黑边上界
        (-0.025, 0.106, 0.120, -side * 0.006, 0.000),  # 肩部拼片下界（与躯干 z=0.562 齐平）
        ( 0.032, 0.098, 0.116, -side * 0.022, 0.000),
        ( 0.076, 0.080, 0.094, -side * 0.042, 0.000),
        ( 0.104, 0.040, 0.046, -side * 0.056, 0.000),
    ]

    def upper_arm_mat(j, zm):
        if -0.180 <= zm <= -0.154:
            return 3
        if -0.154 < zm <= -0.120:
            return 1
        if zm >= -0.025:
            return 1
        return 0

    bm_add_loft(bm_u, upper_rings, segs=24, exp_xy=0.88, cap_bottom=True, cap_top=True, mat_idx=0, uv_scale=(1.4, 1.2), ring_mat_fn=upper_arm_mat, wrinkle_fn=sleeve_fold)
    # 肘关节无缝球头
    bm_add_ellipsoid(bm_u, (0.078, 0.080, 0.080), center=(0.0, 0.004, -0.348), u_segs=16, v_segs=12, mat_idx=1)

    u_obj = create_mesh_obj(f"Mesh_UpperArm_{suf}", bm_u, mat_list=mat_arm, parent=shoulder)

    # --- 前臂袖口 + 五指高山防风手套 ---
    elbow = make_empty(f"Joint_Elbow_{suf}", (0.0, 0.0, -0.347), parent=shoulder)
    bm_f = bmesh.new()
    fore_rings = [
        (-0.295, 0.068, 0.066, 0.0,  0.000),
        (-0.235, 0.084, 0.082, 0.0,  0.004),
        (-0.210, 0.079, 0.079, 0, .004),
        (-0.193, 0.087, 0.087, 0, .004),
        (-0.155, 0.088, 0.086, 0.0,  0.005),
        (-0.070, 0.090, 0.092, 0.0,  0.004),
        ( 0.025, 0.084, 0.088, 0.0,  0.002),
    ]
    bm_add_loft(bm_f, fore_rings, wrinkle_fn=sleeve_fold, segs=24, exp_xy=0.88, cap_bottom=True, cap_top=True, mat_idx=0, uv_scale=(1.2, 1.0))
    # 肘外侧贴合式压胶耐磨细缝（取消旧版突兀黑球）
    bm_add_tube(bm_f, [(side * 0.086, 0.015, -0.255), (side * 0.090, 0.014, -0.145), (side * 0.086, 0.010, -0.020)], radius=0.004, segs=8, mat_idx=2)
    # 魔术贴收紧袖口套 + 调节拉片
    bm_add_loft(bm_f, [(-0.312, 0.070, 0.070), (-0.258, 0.084, 0.082)], segs=24, exp_xy=0.86, cap_bottom=True, cap_top=False, mat_idx=1)
    bm_add_rounded_box(bm_f, (0.022, 0.044, 0.022), center=(side * 0.068, 0.005, -0.285), bevel=0.004, mat_idx=2)

    # 护腕随前臂转动，手套单独绕握把转动。
    bm_add_loft(bm_f,[(-.363,.039,.040),(-.339,.054,.053),(-.302,.061,.060)],segs=16,mat_idx=2)
    glove = bmesh.new()
    bm_add_ellipsoid(glove,(.033,.048,.065),center=(side*.030,.021,0),mat_idx=1)
    bm_add_ellipsoid(glove,(.039,.024,.058),center=(side*.008,.041,.003),mat_idx=2)
    for i in range(4):
        z = .042 - i*.028
        arc = [(side*.039*math.cos(t),-.041*math.sin(t),z-.004*math.sin(t))
               for t in [0,.46,.91,1.35,1.73,2.2,2.65,3.05,3.40-i*.065]]
        bm_add_tube(glove,arc,radius=.0155-i*.0006,segs=10,mat_idx=1)
        bm_add_ellipsoid(glove,(.014,.014,.013),center=arc[-1],u_segs=10,v_segs=6,mat_idx=4)
    bm_add_tube(glove,[(0,.048,0),(-side*.031,.044,.025),(-side*.046,.022,.039),
                       (-side*.048,-.005,.044),(-side*.039,-.024,.044)],radius=.018,segs=12,mat_idx=2)
    create_mesh_obj(f"Mesh_Glove_{suf}",glove,mat_list=mat_arm,parent=elbow,loc=(0,-.033,-.36))

    f_obj = create_mesh_obj(f"Mesh_Forearm_{suf}", bm_f, mat_list=mat_arm, parent=elbow)

    # --- 三节碳纤维/合金登山杖（原点相对 elbow (0, -0.033, -0.360)）---
    stick = make_empty(f"Joint_Stick_{suf}", (0.0, -0.033, -0.360), parent=elbow)
    bm_p = bmesh.new()
    mat_pole = [
        mats["Mat_Steel_Brushed"],
        mats["Mat_Cordura_Dark"],
        mats["Mat_Webbing_Black"],
        mats["Mat_Cork"],
        mats["Mat_Pole_Orange"],
        mats["Mat_Bronze_Accent"],
    ]
    bm_add_cylinder(bm_p, 0.012, 0.014, 1.14, center=(0, 0, -0.57), segs=12, mat_idx=0)
    bm_add_cylinder(bm_p, 0.018, 0.019, 0.54, center=(0, 0, -0.35), segs=12, mat_idx=1)
    bm_add_cylinder(bm_p, 0.021, 0.021, 0.11, center=(0, 0, -0.43), segs=12, mat_idx=4)
    bm_add_cylinder(bm_p, 0.025, 0.025, 0.048, center=(0, 0, -0.63), segs=12, mat_idx=2)
    bm_add_loft(bm_p, [(z,r,r) for z,r in [(-.118,.020),(-.084,.029),(-.059,.023),
        (.036,.024),(.077,.026),(.088,.033),(.093,.033),(.107,.032),(.114,.021)]],
        segs=20,ring_mat_fn=lambda j,z: 4 if j==5 else 2 if j>5 else 3)
    bm_add_tube(bm_p, [(0, 0.025, 0.094), (0, 0.095, 0.06), (0, 0.075, -0.04), (0, 0.025, 0.02)], radius=(0.012, 0.005), segs=6, mat_idx=2)
    bm_add_cylinder(bm_p, 0.064, 0.056, 0.018, center=(0, 0, -1.064), segs=16, mat_idx=1)
    bm_add_cylinder(bm_p, 0.008, 0.018, 0.068, center=(0, 0, -1.136), segs=10, mat_idx=2)

    create_mesh_obj(f"Mesh_Pole_{suf}", bm_p, mat_list=mat_pole, parent=stick)
    return shoulder, elbow, stick


# ---------------------------------------------------------------------------
# 6. 双腿（软壳冲锋裤 + 立体护膝 + 防水雪套 + 皮革重装登山靴）
# ---------------------------------------------------------------------------
def build_leg(side, root_joint, mats):
    suf = "L" if side > 0 else "R"
    hip = make_empty(f"Joint_Hip_{suf}", (0.132 * side, 0.0, 1.035), parent=root_joint)

    mat_leg = [
        mats["Mat_Softshell_Slate"],
        mats["Mat_Cordura_Dark"],
        mats["Mat_Webbing_Black"],
        mats["Mat_Bronze_Accent"],
        mats["Mat_Steel_Brushed"],
        mats["Mat_Reflector"],
    ]

    # --- 大腿（高精度软壳登山裤：自然面料褶皱 + 贴合弧面立体剪裁护膝 + 纤薄压胶拉链袋）---
    bm_t = bmesh.new()
    thigh_rings = [
        (-0.502, 0.088, 0.090, 0.0, -0.008),   # 膝部重叠
        (-0.460, 0.094, 0.100, 0.0, -0.012),
        (-0.415, 0.102, 0.109, 0.0, -0.011),
        (-0.360, 0.114, 0.118, 0.0, -0.006),
        (-0.335, 0.119, 0.127, 0, -.006),
        (-0.317, 0.115, 0.120, 0, -.005),
        (-0.295, 0.123, 0.126, 0.0, -0.002),
        (-0.220, 0.129, 0.132, 0.0,  0.000),
        (-0.140, 0.135, 0.137, 0.0,  0.002),
        (-0.055, 0.139, 0.138, -side * 0.004, 0.002),
        ( 0.040, 0.142, 0.136, -side * 0.008, 0.002),  # 髋部饱满衔接
    ]

    def thigh_wrinkle(ang, t, z):
        # 膝上微褶 + 大腿内侧轻垂褶，第一人称低头看裤腿更有织物垂坠感
        knee_fold = math.exp(-((t - 0.22) / 0.16) ** 2) * 0.028 * math.cos(ang * 3.0 + side * 0.6)
        drape = math.sin(t * math.pi) * 0.018 * math.sin(ang * 2.0 - t * 4.2 * side)
        back_crease = max(0.0, math.cos(ang)) * 0.022 * math.sin(t * math.pi * 4.0)
        return knee_fold + drape - back_crease + .048*math.sin(3*ang+56*z)*math.exp(-((z+.30)/.085)**2)

    bm_add_loft(
        bm_t, thigh_rings, segs=32, exp_xy=0.88, cap_bottom=True, cap_top=True,
        mat_idx=0, wrinkle_fn=thigh_wrinkle, uv_scale=(1.8, 1.5),
    )

    # 贴合弧面立体剪裁 Cordura 护膝片（紧密贴合膝前曲面，带两道横向省道折线，彻底替代旧版厚方盒！）
    uv_t = bm_t.loops.layers.uv.verify()
    kp_rows = 9
    kp_cols = 14
    kp_z0, kp_z1 = -0.490, -0.358
    kp_out = []
    kp_in = []
    for r in range(kp_rows + 1):
        vt = r / kp_rows
        z = kp_z0 + (kp_z1 - kp_z0) * vt
        # 随膝部轮廓线性插值半径
        rx = 0.092 + 0.024 * vt
        ry = 0.098 + 0.022 * vt
        cy = -0.011 + 0.005 * vt
        # 边缘平滑收薄 + 两道立体剪裁省道微棱
        edge_v = math.sin(vt * math.pi)
        pleat = 0.0026 * (math.exp(-((vt - 0.34) / 0.07) ** 2) + math.exp(-((vt - 0.68) / 0.07) ** 2))
        row_o = []
        row_i = []
        for c in range(kp_cols + 1):
            ut = c / kp_cols
            ang = (ut - 0.5) * math.radians(92 + 23*math.sin(vt*math.pi))  # 包覆膝前 -Y 约 104° 弧面
            edge_u = math.sin(ut * math.pi)
            lift = 0.0048 + 0.0065 * (edge_u * edge_v) ** 0.52 + pleat * edge_u
            sx = signed_pow(math.sin(ang), 0.88)
            sy = -signed_pow(math.cos(ang), 0.88)
            row_o.append(bm_t.verts.new(((rx + lift) * sx, cy + (ry + lift) * sy, z)))
            row_i.append(bm_t.verts.new(((rx - 0.003) * sx, cy + (ry - 0.003) * sy, z)))
        kp_out.append(row_o)
        kp_in.append(row_i)
    for r in range(kp_rows):
        for c in range(kp_cols):
            f = bm_t.faces.new((kp_out[r][c], kp_out[r][c + 1], kp_out[r + 1][c + 1], kp_out[r + 1][c]))
            f.material_index = 1
            f.smooth = True
            for lp, uv in zip(f.loops, ((c / kp_cols, r / kp_rows), ((c + 1) / kp_cols, r / kp_rows), ((c + 1) / kp_cols, (r + 1) / kp_rows), (c / kp_cols, (r + 1) / kp_rows))):
                lp[uv_t].uv = (uv[0] * 1.4, uv[1] * 1.4)
    # 封合护膝贴片四周极薄贴边
    for c in range(kp_cols):
        bm_t.faces.new((kp_out[0][c + 1], kp_out[0][c], kp_in[0][c], kp_in[0][c + 1])).material_index = 2
        bm_t.faces.new((kp_out[kp_rows][c], kp_out[kp_rows][c + 1], kp_in[kp_rows][c + 1], kp_in[kp_rows][c])).material_index = 2
    for r in range(kp_rows):
        bm_t.faces.new((kp_out[r][0], kp_out[r + 1][0], kp_in[r + 1][0], kp_in[r][0])).material_index = 2
        bm_t.faces.new((kp_out[r + 1][kp_cols], kp_out[r][kp_cols], kp_in[r][kp_cols], kp_in[r + 1][kp_cols])).material_index = 2

    # 裤缝外侧立体走线滚边
    bm_add_tube(
        bm_t,
        [(side * 0.139, 0.004, -0.02), (side * 0.130, 0.002, -0.18), (side * 0.114, -0.004, -0.35), (side * 0.095, -0.008, -0.47)],
        radius=0.0036, segs=8, mat_idx=2,
    )
    # 膝关节无缝衔接球（同裤色平滑衔接）
    bm_add_ellipsoid(bm_t, (0.090, 0.092, 0.090), center=(0.0, 0.0, -0.470), u_segs=20, v_segs=14, mat_idx=0)
    # 纤薄贴身大腿拉链工装袋 + 防水压胶拉链条与橙/铜拉头
    bm_add_rounded_box(bm_t, (0.024, 0.128, 0.148), center=(side * 0.122, -0.004, -0.205), bevel=0.009, segs=3, mat_idx=1)
    bm_add_rounded_box(bm_t, (0.010, 0.134, 0.013), center=(side * 0.134, -0.004, -0.155), bevel=0.003, segs=2, mat_idx=2)
    bm_add_rounded_box(bm_t, (0.008, 0.014, 0.018), center=(side * 0.139, -0.048, -0.162), bevel=0.002, segs=1, mat_idx=3)

    create_mesh_obj(f"Mesh_Thigh_{suf}", bm_t, mat_list=mat_leg, parent=hip)

    # --- 小腿（裤腿自然微褶 + 高帮防水防雪套 Gaiter，单层无穿插锯齿）---
    knee = make_empty(f"Joint_Knee_{suf}", (0.0, 0.0, -0.470), parent=hip)
    bm_s = bmesh.new()
    shin_rings = [
        (-0.440, 0.106, 0.118, 0.0,  0.004),   # 雪套底口（流畅包覆登山靴踝口，零穿模）
        (-0.320, 0.110, 0.122, 0.0,  0.010),
        (-0.200, 0.113, 0.126, 0.0,  0.015),   # 雪套顶口分界
        (-0.186, 0.105, 0.118, 0.0,  0.014),   # 收回软壳裤腿
        (-0.085, 0.096, 0.104, 0.0,  0.006),
        ( 0.015, 0.088, 0.090, 0.0,  0.000),
        ( 0.055, 0.072, 0.074, 0.0,  0.000),
    ]
    bm_add_loft(
        bm_s, shin_rings, segs=32, exp_xy=0.86, cap_bottom=True, cap_top=True,
        mat_idx=0, uv_scale=(1.8, 1.4), ring_mat_fn=lambda j, zm: 1 if zm < -0.195 else 0,
        wrinkle_fn=lambda a, t, z: (0.020 * math.sin(a * 3.0 + t * 6.0) if z > -0.19 else 0.008 * math.cos(a * 4.0)),
    )
    bm_add_rounded_box(bm_s, (0.026, 0.016, 0.235), center=(0.0, -0.116, -0.315), bevel=0.004, mat_idx=2)
    bm_add_loft(bm_s, [(-0.214, 0.116, 0.129, 0, 0.015), (-0.196, 0.116, 0.129, 0, 0.015)], segs=24, exp_xy=0.86, cap_bottom=False, cap_top=False, mat_idx=2)
    bm_add_rounded_box(bm_s, (0.034, 0.016, 0.020), center=(side * 0.066, -0.100, -0.205), rot=(0, 0, s_rot(side, 0.45)), bevel=0.003, mat_idx=3)

    create_mesh_obj(f"Mesh_Shin_{suf}", bm_s, mat_list=mat_leg, parent=knee)

    # --- 高帮重装皮革登山靴（鞋底落地 Z=-0.120 相对 ankle -> 世界 Z=0.000）---
    ankle = make_empty(f"Joint_Ankle_{suf}", (0.0, 0.0, -0.445), parent=knee)
    bm_b = bmesh.new()
    mat_boot = [
        mats["Mat_Boot_Leather"],
        mats["Mat_Rubber_Sole"],
        mats["Mat_Cordura_Dark"],
        mats["Mat_Bronze_Accent"],
        mats["Mat_Webbing_Black"],
    ]

    # 1) 皮革靴身 + 高帮踝筒（人物朝 -Y，所以鞋尖向 -Y 延伸！）
    boot_rings = [
        (-0.082, 0.104, 0.188, 0.0, -0.062),   # 贴橡胶包边上缘
        (-0.042, 0.108, 0.186, 0.0, -0.060),   # 脚背丰满
        ( 0.002, 0.102, 0.162, 0.0, -0.046),   # 鞋舌弯折
        ( 0.044, 0.092, 0.120, 0.0, -0.006),   # 踝口收束
        ( 0.112, 0.095, 0.106, 0.0,  0.012),   # 高帮靴领
    ]
    bm_add_loft(bm_b, boot_rings, segs=24, exp_xy=0.58, cap_bottom=True, cap_top=True, mat_idx=0, uv_scale=(1.5, 1.2))

    # 软垫深灰靴领口
    bm_add_loft(bm_b, [(0.078, 0.099, 0.112, 0, 0.010), (0.118, 0.102, 0.114, 0, 0.012)], segs=24, exp_xy=0.62, cap_bottom=False, cap_top=True, mat_idx=2)

    # 2) 360° 全周高强度防撞橡胶包边 + 加厚中底
    rand_rings = [
        (-0.112, 0.112, 0.196, 0.0, -0.064),
        (-0.086, 0.116, 0.200, 0.0, -0.066),
        (-0.056, 0.110, 0.192, 0.0, -0.064),
    ]
    bm_add_loft(bm_b, rand_rings, segs=24, exp_xy=0.54, cap_bottom=True, cap_top=True, mat_idx=1)

    # 3) Vibram 锯齿凸纹橡胶大底（底部精确落在 z = -0.122）
    bm_add_loft(
        bm_b,
        [(-0.122, 0.106, 0.190, 0.0, -0.062), (-0.106, 0.112, 0.196, 0.0, -0.064)],
        segs=24,
        exp_xy=0.52,
        cap_bottom=True,
        cap_top=False,
        mat_idx=1,
    )
    # 大底横向防滑齿块
    for ty in (-0.215, -0.165, -0.115, -0.060, 0.025, 0.075):
        bm_add_rounded_box(bm_b, (0.185, 0.026, 0.016), center=(0.0, ty, -0.118), bevel=0.003, mat_idx=1)

    # 4) 金属鞋带 D 环、交叉鞋带与后跟冰爪卡槽
    for i in range(4):
        lz = .001 + i * .021
        ly = -.202 + i * .025
        for s_l in (-1, 1):
            bm_add_ellipsoid(bm_b, (0.012, 0.012, 0.010), center=(s_l * 0.062, ly, lz), u_segs=8, v_segs=6, mat_idx=3)
            if i < 3:
                bm_add_tube(bm_b,[(s_l*.062,ly,lz),(0,ly-.011,lz+.018),(-s_l*.062,ly+.025,lz+.021)],
                            radius=.005,segs=6,mat_idx=3)
    # 后跟 TPU 冰爪卡台 + 提鞋织带环
    bm_add_rounded_box(bm_b, (0.136, 0.028, 0.048), center=(0.0, 0.128, -0.068), bevel=0.005, mat_idx=1)
    bm_add_tube(bm_b, [(0.0, 0.118, 0.105), (0.0, 0.156, 0.125), (0.0, 0.118, 0.135)], radius=0.008, segs=6, mat_idx=4)

    create_mesh_obj(f"Mesh_Boot_{suf}", bm_b, mat_list=mat_boot, parent=ankle)
    return hip, knee, ankle


def s_rot(side, val):
    return side * val


# ---------------------------------------------------------------------------
# 组装完整角色层级
# ---------------------------------------------------------------------------
def build_hiker(mats, name_prefix="", loc=(0, 0, 0), rot=(0, 0, 0), loadout="balanced", show_harness=True, show_poles=True):
    root = make_empty(f"{name_prefix}Hiker_Root", loc=loc)
    root.rotation_euler = Euler(rot, "XYZ")

    upper = make_empty(f"{name_prefix}Joint_Upper", (0.0, 0.0, 1.035), parent=root)
    build_jacket(upper, mats)

    head = make_empty(f"{name_prefix}Joint_Head", (0.0, 0.0, 0.838), parent=upper)
    _, headlamp_lens = build_head(head, mats)

    bag = make_empty(f"{name_prefix}Joint_Bag", (0.0, 0.316, 0.373), parent=upper)
    packs = {}
    for v in ("light", "balanced", "heavy"):
        p_obj = build_pack_variant(v, bag, mats)
        packs[v] = p_obj
        vis = (v == loadout)
        p_obj.hide_render = not vis
        # 保留 hide_viewport=False，导出 GLB 时由脚本统一展示全部变体
    harness = build_pack_harness(bag, mats)
    if not show_harness:
        harness.hide_render = True
        for p in packs.values():
            p.hide_render = True

    arms = {}
    for side in (1, -1):
        sh, el, st = build_arm(side, upper, mats)
        arms[side] = (sh, el, st)
        if not show_poles:
            for ch in st.children:
                ch.hide_render = True

    legs = {}
    for side in (1, -1):
        legs[side] = build_leg(side, root, mats)

    return {
        "root": root,
        "upper": upper,
        "head": head,
        "headlamp_lens": headlamp_lens,
        "bag": bag,
        "packs": packs,
        "harness": harness,
        "arms": arms,
        "legs": legs,
    }


# ---------------------------------------------------------------------------
# 棚拍与多角度 EEVEE 预览渲染
# ---------------------------------------------------------------------------
def setup_studio_render(samples=48):
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    if hasattr(scene.eevee, "taa_render_samples"):
        scene.eevee.taa_render_samples = samples
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 960
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Punchy"
    scene.view_settings.exposure = 0.15

    # 深雪山冷蓝暗棚背景
    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Color"].default_value = (0.055, 0.085, 0.130, 1.0)
    bg.inputs["Strength"].default_value = 0.9
    out = nt.nodes.new("ShaderNodeOutputWorld")
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])

    # 雪地微反光圆台底座
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=48, radius1=4.8, radius2=4.8, depth=0.08, matrix=Matrix.Translation((0, 0, -0.04)))
    floor_mat = bpy.data.materials.new("Mat_Studio_Floor")
    floor_mat.use_nodes = True
    bsdf = floor_mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.14, 0.18, 0.23, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.72
    floor = create_mesh_obj("Studio_Floor", bm, mat=floor_mat)

    # 三点高山摄影棚布光（暖阳主光 + 冷雪山轮廓光 + 柔和补光）
    lights = []

    def add_area(name, loc, target, energy, size, color):
        ld = bpy.data.lights.new(name, type="AREA")
        ld.energy = energy
        ld.size = size
        ld.color = color
        lo = bpy.data.objects.new(name, ld)
        lo.location = Vector(loc)
        direction = Vector(target) - Vector(loc)
        lo.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        scene.collection.objects.link(lo)
        lights.append(lo)
        return lo

    add_area("KeyLight",  ( 2.8, -3.4, 3.2), (0, 0, 1.15), 240.0, 2.2, (1.00, 0.92, 0.82))
    add_area("FillLight", (-2.6, -2.2, 2.0), (0, 0, 1.10),  75.0, 2.8, (0.70, 0.85, 1.00))
    add_area("RimLight",  (-1.8,  3.2, 2.9), (0, 0, 1.35), 210.0, 1.8, (0.68, 0.88, 1.00))
    add_area("RimLight2", ( 2.2,  2.8, 2.2), (0, 0, 1.25), 110.0, 1.6, (1.00, 0.84, 0.68))

    cam_data = bpy.data.cameras.new("StudioCam")
    cam = bpy.data.objects.new("StudioCam", cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam
    return cam, floor, lights


def aim_camera(cam, loc, target, lens=58):
    cam.location = Vector(loc)
    direction = Vector(target) - Vector(loc)
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = lens


def apply_standing_hero_pose(h):
    """自然站姿：双臂微曲握杖、右脚微前、头微侧。"""
    h["upper"].rotation_euler = Euler((0.04, 0.0, 0.04), "XYZ")
    h["head"].rotation_euler = Euler((-0.03, 0.0, -0.10), "XYZ")
    for side in (1, -1):
        sh, el, st = h["arms"][side]
        sh.rotation_euler = Euler((-0.20 + side * 0.06, -side * 0.14, 0.0), "XYZ")
        el.rotation_euler = Euler((0.88, 0.0, 0.0), "XYZ")
        st.rotation_euler = Euler((-0.68, 0.0, 0.0), "XYZ")
    # 腿部微开自然站稳
    hl, kl, al = h["legs"][1]
    hr, kr, ar = h["legs"][-1]
    hl.rotation_euler = Euler((0.06, -0.04, 0.0), "XYZ")
    kl.rotation_euler = Euler((-0.10, 0.0, 0.0), "XYZ")
    al.rotation_euler = Euler((0.04, 0.0, 0.0), "XYZ")
    hr.rotation_euler = Euler((-0.05, 0.04, 0.0), "XYZ")
    kr.rotation_euler = Euler((-0.04, 0.0, 0.0), "XYZ")
    ar.rotation_euler = Euler((0.09, 0.0, 0.0), "XYZ")


def apply_tent_seated_pose(h):
    """复刻 tent-interior.js 帐内盘坐姿态，检查近景关节点与观感。"""
    h["root"].location = Vector((0.0, 0.0, -0.46))
    h["upper"].rotation_euler = Euler((-0.14, 0.0, -0.08), "XYZ")
    h["head"].rotation_euler = Euler((-0.04, 0.0, 0.16), "XYZ")
    for side in (1, -1):
        sh, el, st = h["arms"][side]
        sh.rotation_euler = Euler((0.46, -side * 0.24, side * 0.12), "XYZ")
        el.rotation_euler = Euler((1.02, 0.0, -side * 0.28), "XYZ")
        for ch in st.children:
            ch.hide_render = True
        hp, kn, an = h["legs"][side]
        hp.rotation_euler = Euler((1.40, -side * 0.18, -side * 0.36), "XYZ")
        kn.rotation_euler = Euler((-1.78, 0.0, 0.0), "XYZ")
        an.rotation_euler = Euler((0.36, 0.0, 0.0), "XYZ")
    h["harness"].hide_render = True
    for p in h["packs"].values():
        p.hide_render = True


def reset_bind_pose(h):
    """重置为标准直立绑定姿态（导出 GLB 专用，与 outfit.js 默认零旋转完全一致）。"""
    h["root"].location = Vector((0, 0, 0))
    h["root"].rotation_euler = Euler((0, 0, 0), "XYZ")
    h["upper"].rotation_euler = Euler((0, 0, 0), "XYZ")
    h["head"].rotation_euler = Euler((0, 0, 0), "XYZ")
    h["bag"].rotation_euler = Euler((0, 0, 0), "XYZ")
    h["harness"].hide_render = False
    for p in h["packs"].values():
        p.hide_render = False
        p.hide_viewport = False
    for side in (1, -1):
        sh, el, st = h["arms"][side]
        sh.rotation_euler = Euler((0, 0, 0), "XYZ")
        el.rotation_euler = Euler((0, 0, 0), "XYZ")
        st.rotation_euler = Euler((0, 0, 0), "XYZ")
        for ch in st.children:
            ch.hide_render = False
        hp, kn, an = h["legs"][side]
        hp.rotation_euler = Euler((0, 0, 0), "XYZ")
        kn.rotation_euler = Euler((0, 0, 0), "XYZ")
        an.rotation_euler = Euler((0, 0, 0), "XYZ")


def set_shell_preview_color(mats, rgb):
    m = mats["Mat_Shell_Tint"]
    node = m.node_tree.nodes.get("ShellTintMultiply")
    if node is not None:
        node.inputs["B"].default_value = (*rgb, 1.0)


def render_previews(out_dir, hero, mats, cam, floor, lights, tex):
    os.makedirs(out_dir, exist_ok=True)
    scene = bpy.context.scene

    # 1) 正面 3/4 完整全身棚拍（救援橙红冲锋衣 + 标准装）
    set_shell_preview_color(mats, (0.86, 0.26, 0.11))
    apply_standing_hero_pose(hero)
    hero["headlamp_lens"].hide_render = False
    aim_camera(cam, (1.65, -4.45, 1.42), (0.0, 0.0, 1.13), lens=48)
    scene.render.filepath = os.path.join(out_dir, "01_hero_front_34.png")
    bpy.ops.render.render(write_still=True)

    # 2) 头部雪镜 + 护脸 + 头灯 + 胸口五金超近景特写
    aim_camera(cam, (0.68, -1.68, 1.92), (0.0, -0.06, 1.82), lens=62)
    scene.render.filepath = os.path.join(out_dir, "02_head_chest_closeup.png")
    bpy.ops.render.render(write_still=True)

    # 3) 登山靴 + 雪套 + 五指手套细节特写（右前侧斜低机位）
    aim_camera(cam, (1.28, -1.58, 0.56), (0.04, -0.06, 0.42), lens=50)
    scene.render.filepath = os.path.join(out_dir, "03_boots_gloves_detail.png")
    bpy.ops.render.render(write_still=True)

    # 4) 帐内暖光盘坐近景预览（完整取景：头灯雪镜 + 卸包冲锋衣 + 五指手套 + 盘腿）
    set_shell_preview_color(mats, (0.16, 0.54, 0.72))
    apply_tent_seated_pose(hero)
    # 坐姿双臂前伸微弯，清晰展示袖口与五指手套
    for side in (1, -1):
        sh, el, _ = hero["arms"][side]
        sh.rotation_euler = Euler((0.62, -side * 0.18, side * 0.18), "XYZ")
        el.rotation_euler = Euler((0.92, 0.0, -side * 0.36), "XYZ")
    warm_ld = bpy.data.lights.new("TentWarmLamp", type="POINT")
    warm_ld.energy = 140.0
    warm_ld.color = (1.0, 0.72, 0.40)
    warm_lo = bpy.data.objects.new("TentWarmLamp", warm_ld)
    warm_lo.location = Vector((-0.55, -0.95, 1.95))
    scene.collection.objects.link(warm_lo)
    for lo in lights:
        lo.data.energy *= 0.35
    aim_camera(cam, (-1.10, -2.68, 1.38), (0.0, -0.05, 1.04), lens=44)
    scene.render.filepath = os.path.join(out_dir, "04_tent_seated_closeup.png")
    bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(warm_lo, do_unlink=True)
    for lo in lights:
        lo.data.energy /= 0.35

    # 5) 轻装 / 标准 / 重装 三档背面并排对比
    reset_bind_pose(hero)
    hero["root"].location = Vector((0.0, 0.0, 0.0))
    set_shell_preview_color(mats, (0.86, 0.26, 0.11))
    # 仅留中间 hero 为 standard，两侧各建轻装与重装副本（用独立颜色区分展示）
    for v, p in hero["packs"].items():
        p.hide_render = (v != "balanced")

    mats_light = build_materials(tex, preview_shell_color=(0.20, 0.56, 0.68))
    mats_heavy = build_materials(tex, preview_shell_color=(0.82, 0.58, 0.16))
    h_light = build_hiker(mats_light, name_prefix="CmpL_", loc=(-1.05, 0.0, 0.0), loadout="light")
    h_heavy = build_hiker(mats_heavy, name_prefix="CmpH_", loc=( 1.05, 0.0, 0.0), loadout="heavy")

    aim_camera(cam, (0.12, 5.15, 1.62), (0.02, 0.10, 1.15), lens=46)
    scene.render.filepath = os.path.join(out_dir, "05_loadouts_back_compare.png")
    bpy.ops.render.render(write_still=True)

    # 清理对比用临时对象
    def remove_tree(obj):
        for ch in list(obj.children):
            remove_tree(ch)
        bpy.data.objects.remove(obj, do_unlink=True)

    remove_tree(h_light["root"])
    remove_tree(h_heavy["root"])


# ---------------------------------------------------------------------------
# 导出生产 GLB（仅导出 Hiker_Root 完整层级，冲锋衣主材质设为纯白基色供运行时动态染色）
# ---------------------------------------------------------------------------
def export_production_glb(glb_path, hero, mats):
    reset_bind_pose(hero)
    # 将 Mat_Shell_Tint 乘色恢复为纯白 (1,1,1)，确保 Three.js 中 material.color.set(playerColor) 色彩准确
    set_shell_preview_color(mats, (1.0, 1.0, 1.0))
    bpy.context.view_layer.update()

    # 仅选中 Hiker_Root 及其所有子孙节点
    bpy.ops.object.select_all(action="DESELECT")

    def select_tree(obj):
        obj.hide_viewport = False
        obj.hide_render = False
        obj.select_set(True)
        for ch in obj.children:
            select_tree(ch)

    select_tree(hero["root"])
    bpy.context.view_layer.objects.active = hero["root"]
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
    print(f"[build-hiker] Exported GLB -> {glb_path} ({size_kb:.1f} KB)")


def main():
    args = parse_args()
    clear_scene()
    with tempfile.TemporaryDirectory(prefix="aotai_hiker_tex_") as tmp_dir:
        tex = generate_textures(tmp_dir)
        mats = build_materials(tex)
        hero = build_hiker(mats, loadout="balanced")

        if args.out_dir and not args.skip_renders:
            cam, floor, lights = setup_studio_render(samples=args.samples)
            render_previews(args.out_dir, hero, mats, cam, floor, lights, tex)
            blend_path = os.path.join(args.out_dir, "hiker-character.blend")
            # 保存前复原到站立展示姿态方便打开查看
            set_shell_preview_color(mats, (0.86, 0.26, 0.11))
            apply_standing_hero_pose(hero)
            bpy.ops.wm.save_as_mainfile(filepath=blend_path)
            print(f"[build-hiker] Saved .blend -> {blend_path}")

        if args.export_glb:
            export_production_glb(args.export_glb, hero, mats)


if __name__ == "__main__":
    main()
