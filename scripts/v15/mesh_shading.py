"""Blender 建模脚本共用的接触阴影。"""
import math
from mathutils import Vector


def bake_occlusion(bm, reach=.032, samples=24):
    """将近距离接触阴影写入顶点色，指缝在阴天也有层次。"""
    from mathutils.bvhtree import BVHTree
    bm.normal_update()
    tree = BVHTree.FromBMesh(bm)
    shade = bm.verts.layers.float_color.new("Occlusion")
    rays = []
    for i in range(samples):
        r, a = math.sqrt((i + .5) / samples), i * 2.399963
        rays.append(Vector((r * math.cos(a), r * math.sin(a), math.sqrt(1 - r*r))))
    for v in bm.verts:
        if v.normal.length < .5:
            continue
        q = v.normal.to_track_quat('Z', 'Y')
        start = v.co + v.normal * .0004
        occ = 0
        for d in rays:
            dist = tree.ray_cast(start, q @ d, reach)[3]
            if dist is not None:
                occ += 1 - dist / reach
        light = max(.24, 1 - occ / samples) ** 1.45
        v[shade] = (light, light, light, 1)
