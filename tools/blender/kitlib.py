"""
Shared helpers for the Northern Sleeper hard-surface kits (run with Blender as a Python module: `python3 tools/blender/<kit>.py`).

Pieces are modelled with bmesh from profiles and boxes, then finished the way a game environment artist would:
a small chamfer on every hard edge (Bevel modifier, 2 segments, harden normals) and face-weighted normals
(Weighted Normal modifier, keep sharp), so edges catch light instead of reading as razor-thin PS1 boxes.
No UVs: the runtime samples a tiling material array triplanarly in metres, so texel density is the same on
every piece (see src/systems/kit.ts). Each face carries a material id in its material index.

Output (one kit = one JSON file, so the artifact host can serve it):
  <name>.json : { pieces: { name: { v0, vn, i0, in, min, max } }, vertexBytes, indexOffset, materials, data }
  data (base64): per vertex  float32 x,y,z | int8 nx,ny,nz | uint8 material   (16 bytes), then uint32 indices
"""
import base64
import json
import math
import struct

import bpy  # noqa: I001  (bpy must load first: it provides bmesh / mathutils)
import bmesh
from mathutils import Vector

MAT = {'concrete': 0, 'concreteDark': 1, 'paint': 2, 'galv': 3, 'led': 4, 'lamp': 5, 'rubber': 6, 'tile': 7,
       'glass': 8, 'alu': 9, 'paintLight': 10, 'rust': 11, 'yellow': 12, 'wood': 13}


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def new_obj(name):
    me = bpy.data.meshes.new(name)
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def box(bm, lo, hi, mat):
    """Axis-aligned box into bm (lo / hi are (x, y, z))."""
    (x0, y0, z0), (x1, y1, z1) = lo, hi
    vs = [bm.verts.new(v) for v in [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0),
                                     (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]]
    for f in [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (2, 3, 7, 6), (1, 2, 6, 5), (0, 4, 7, 3)]:
        bm.faces.new([vs[i] for i in f]).material_index = mat


def prism(bm, profile, z0, z1, mat, caps=True, cap_mat=None):
    """Extrude a closed CCW profile [(x, y), ...] (in the xy plane) from z0 to z1 (z = along the track)."""
    a = [bm.verts.new((x, y, z0)) for x, y in profile]
    b = [bm.verts.new((x, y, z1)) for x, y in profile]
    n = len(profile)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new([a[i], a[j], b[j], b[i]]).material_index = mat
    if caps:
        bm.faces.new(list(reversed(a))).material_index = mat if cap_mat is None else cap_mat
        bm.faces.new(b).material_index = mat if cap_mat is None else cap_mat


def cylinder(bm, c, r0, r1, y0, y1, mat, seg=12, axis='y'):
    """Tapered cylinder along +y (or along z) centred on c = (x, z) / (x, y)."""
    ring0, ring1 = [], []
    for k in range(seg):
        t = 2 * math.pi * k / seg
        ca, sa = math.cos(t), math.sin(t)
        if axis == 'y':
            ring0.append(bm.verts.new((c[0] + r0 * ca, y0, c[1] + r0 * sa)))
            ring1.append(bm.verts.new((c[0] + r1 * ca, y1, c[1] + r1 * sa)))
        else:
            ring0.append(bm.verts.new((c[0] + r0 * ca, c[1] + r0 * sa, y0)))
            ring1.append(bm.verts.new((c[0] + r1 * ca, c[1] + r1 * sa, y1)))
    for k in range(seg):
        j = (k + 1) % seg
        f = bm.faces.new([ring0[k], ring0[j], ring1[j], ring1[k]])
        f.material_index = mat
    bm.faces.new(list(reversed(ring0)) if axis == 'y' else ring0).material_index = mat
    bm.faces.new(ring1 if axis == 'y' else list(reversed(ring1))).material_index = mat
    bm.normal_update()


def finish(ob, bm, bevel=0.012, segments=2, angle=35):
    """bmesh → object, recalc normals, chamfer hard edges, face-weighted normals; returns the evaluated mesh data."""
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()
    if bevel > 0:
        m = ob.modifiers.new('bevel', 'BEVEL')
        m.width = bevel
        m.segments = segments
        m.limit_method = 'ANGLE'
        m.angle_limit = math.radians(angle)
        m.harden_normals = True
        m.miter_outer = 'MITER_ARC'
        m.use_clamp_overlap = True
    w = ob.modifiers.new('wn', 'WEIGHTED_NORMAL')
    w.keep_sharp = True
    w.weight = 50
    w.mode = 'FACE_AREA'
    dg = bpy.context.evaluated_depsgraph_get()
    ev = ob.evaluated_get(dg)
    return ev.to_mesh()


def mesh_arrays(me):
    """Split per corner (custom normals) → unique (position, normal, material) vertices + triangle indices."""
    me.calc_loop_triangles()
    nrm = me.corner_normals
    verts, index, key = [], [], {}
    for tri in me.loop_triangles:
        mat = tri.material_index
        for li in tri.loops:
            vi = me.loops[li].vertex_index
            p = me.vertices[vi].co
            n = nrm[li].vector
            k = (round(p.x, 5), round(p.y, 5), round(p.z, 5), round(n.x, 2), round(n.y, 2), round(n.z, 2), mat)
            idx = key.get(k)
            if idx is None:
                idx = len(verts)
                key[k] = idx
                verts.append((p.x, p.y, p.z, n.x, n.y, n.z, mat))
            index.append(idx)
    return verts, index


def write_kit(path_noext, pieces):
    """pieces: list of (name, verts, index). Writes .bin + .json."""
    vbuf, ibuf, meta = bytearray(), bytearray(), {}
    vbase = 0
    for name, verts, index in pieces:
        xs = [v[0] for v in verts]; ys = [v[1] for v in verts]; zs = [v[2] for v in verts]
        meta[name] = {'v0': vbase, 'vn': len(verts), 'i0': len(ibuf) // 4, 'in': len(index),
                      'min': [min(xs), min(ys), min(zs)], 'max': [max(xs), max(ys), max(zs)]}
        for x, y, z, nx, ny, nz, m in verts:
            vbuf += struct.pack('<fffbbbB', x, y, z, int(round(nx * 127)), int(round(ny * 127)), int(round(nz * 127)), m)
        for i in index:
            ibuf += struct.pack('<I', i + 0)
        vbase += len(verts)
    info = {'pieces': meta, 'vertexCount': vbase, 'vertexBytes': len(vbuf), 'indexOffset': len(vbuf),
            'indexCount': len(ibuf) // 4, 'materials': MAT}
    with open(path_noext + '.json', 'w') as f:
        json.dump({**info, 'data': base64.b64encode(bytes(vbuf + ibuf)).decode('ascii')}, f, separators=(',', ':'))
    tris = sum(len(i) for _, _, i in pieces) // 3
    print(f'{path_noext}: {len(pieces)} pieces, {vbase} verts, {tris} tris, {len(vbuf) + len(ibuf)} bytes')
    return info


def build(name, fn, **kw):
    """Run fn(bm) to fill a bmesh, finish it, return (name, verts, index)."""
    ob = new_obj(name)
    bm = bmesh.new()
    fn(bm)
    me = finish(ob, bm, **kw)
    v, i = mesh_arrays(me)
    return name, v, i
