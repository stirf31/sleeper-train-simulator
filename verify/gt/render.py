"""Path-traced ground truth of the exported cabin (Blender Cycles).
usage: python3 render.py SCENE.json VIEW.json OUT.exr [samples] [w h]
Units match three.js exactly: a point light of three intensity I (RE_Direct: E = I/d²) is 4π·I W in Cycles; window
radiance = emission strength. Shades are translucent fabric / opal glass with the lamp inside (light leaks
physically); nothing of the live renderer's approximations (fill, bounce, AO, window form factor) is used."""
import bpy, sys, json, base64, math, os, tempfile
import numpy as np

scene_p, view_p, out_p = sys.argv[1:4]
spp = int(sys.argv[4]) if len(sys.argv) > 4 else 256
W, H = (int(sys.argv[5]), int(sys.argv[6])) if len(sys.argv) > 6 else (320, 180)
S = json.load(open(scene_p)); V = json.load(open(view_p))
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.samples = spp
sc.cycles.use_denoising = True
sc.cycles.max_bounces = 8; sc.cycles.diffuse_bounces = 4; sc.cycles.glossy_bounces = 3; sc.cycles.transmission_bounces = 6
sc.cycles.sample_clamp_indirect = 8.0
sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = W, H, 100
sc.view_settings.view_transform = 'Standard'; sc.view_settings.look = 'None'
sc.render.image_settings.file_format = 'OPEN_EXR'; sc.render.image_settings.color_depth = '32'
sc.render.filepath = out_p

def conv(a):            # three (x, y, z) Y-up  ->  Blender (x, -z, y) Z-up
    a = a.reshape(-1, 3); return np.stack([a[:, 0], -a[:, 2], a[:, 1]], 1)
def arr(s, dt=np.float32):
    return np.frombuffer(base64.b64decode(s), dtype=dt) if s else None

tmp = tempfile.mkdtemp()
def image(t, name, srgb):
    if not t: return None
    p = os.path.join(tmp, name + '.png')
    open(p, 'wb').write(base64.b64decode(t['url'].split(',', 1)[1]))
    im = bpy.data.images.load(p); im.colorspace_settings.name = 'sRGB' if srgb else 'Non-Color'
    return im

FIXTURE_ROLES = {'linenShade', 'pleatShade', 'pendantGlass', 'lens'}
mats = []
for i, M in enumerate(S['materials']):
    m = bpy.data.materials.new(f"m{i}_{M['role']}"); m.use_nodes = True
    nt = m.node_tree; N = nt.nodes; Lk = nt.links
    bsdf = N['Principled BSDF']; outn = N['Material Output']
    col = M['color']
    bsdf.inputs['Base Color'].default_value = (*col, 1)
    bsdf.inputs['Roughness'].default_value = M['roughness']
    bsdf.inputs['Metallic'].default_value = M['metalness']
    base = None
    uvn = N.new('ShaderNodeUVMap')
    def tex(t, name, srgb):
        im = image(t, name, srgb)
        if not im: return None
        tn = N.new('ShaderNodeTexImage'); tn.image = im
        mp = N.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value = (t['repeat'][0], t['repeat'][1], 1)
        mp.inputs['Location'].default_value = (t['offset'][0], t['offset'][1], 0)
        Lk.new(uvn.outputs['UV'], mp.inputs['Vector']); Lk.new(mp.outputs['Vector'], tn.inputs['Vector'])
        return tn
    tm = tex(M['map'], f'map{i}', M['map']['srgb'] if M['map'] else True)
    mul = N.new('ShaderNodeMix'); mul.data_type = 'RGBA'; mul.blend_type = 'MULTIPLY'; mul.inputs['Factor'].default_value = 1
    mul.inputs[6].default_value = (*col, 1); mul.inputs[7].default_value = (1, 1, 1, 1)
    if tm: Lk.new(tm.outputs['Color'], mul.inputs[7])
    base = mul.outputs[2]
    if M['vertexColors']:
        va = N.new('ShaderNodeVertexColor'); va.layer_name = 'Col'
        mul2 = N.new('ShaderNodeMix'); mul2.data_type = 'RGBA'; mul2.blend_type = 'MULTIPLY'; mul2.inputs['Factor'].default_value = 1
        Lk.new(base, mul2.inputs[6]); Lk.new(va.outputs['Color'], mul2.inputs[7]); base = mul2.outputs[2]
    Lk.new(base, bsdf.inputs['Base Color'])
    rm = tex(M['roughnessMap'], f'rough{i}', False)
    if rm:
        sep = N.new('ShaderNodeSeparateColor'); Lk.new(rm.outputs['Color'], sep.inputs['Color'])
        rmul = N.new('ShaderNodeMath'); rmul.operation = 'MULTIPLY'; rmul.inputs[1].default_value = M['roughness']
        Lk.new(sep.outputs['Green'], rmul.inputs[0]); Lk.new(rmul.outputs[0], bsdf.inputs['Roughness'])
    if M['sheen']: bsdf.inputs['Sheen Weight'].default_value = M['sheen']
    if M['clearcoat']: bsdf.inputs['Coat Weight'].default_value = M['clearcoat']
    alpha = M['opacity']
    am = tex(M['alphaMap'], f'alpha{i}', False)
    if am:
        sep = N.new('ShaderNodeSeparateColor'); Lk.new(am.outputs['Color'], sep.inputs['Color'])
        gt = N.new('ShaderNodeMath'); gt.operation = 'GREATER_THAN'; gt.inputs[1].default_value = M['alphaTest'] or 0.5
        Lk.new(sep.outputs['Green'], gt.inputs[0]); Lk.new(gt.outputs[0], bsdf.inputs['Alpha'])
    elif alpha < 1:
        bsdf.inputs['Alpha'].default_value = alpha
    if M['role'] in FIXTURE_ROLES:
        # the shade is the light's diffuser: fabric / opal glass that passes light through (lamp inside)
        tr = N.new('ShaderNodeBsdfTranslucent'); Lk.new(base, tr.inputs['Color'])
        mix = N.new('ShaderNodeMixShader')
        mix.inputs['Fac'].default_value = 0.5 if M['role'] in ('linenShade', 'pleatShade') else 0.7
        Lk.new(bsdf.outputs['BSDF'], mix.inputs[1]); Lk.new(tr.outputs['BSDF'], mix.inputs[2])
        Lk.new(mix.outputs['Shader'], outn.inputs['Surface'])
        bsdf.inputs['Alpha'].default_value = 1
    elif any(M['emissive']) and M['emissiveIntensity'] > 0:
        bsdf.inputs['Emission Color'].default_value = (*M['emissive'], 1)
        bsdf.inputs['Emission Strength'].default_value = M['emissiveIntensity']
    mats.append(m)

for k, Ms in enumerate(S['meshes']):
    P = conv(arr(Ms['pos'])); n = len(P)
    idx = arr(Ms['idx'], np.uint32) if Ms['idx'] else np.arange(n, dtype=np.uint32)
    tris = idx.reshape(-1, 3)
    me = bpy.data.meshes.new(f'mesh{k}')
    me.vertices.add(n); me.vertices.foreach_set('co', P.ravel())
    me.loops.add(len(idx)); me.loops.foreach_set('vertex_index', idx.astype(np.int32))
    me.polygons.add(len(tris)); me.polygons.foreach_set('loop_start', np.arange(0, len(idx), 3, dtype=np.int32))
    me.update(); me.validate(clean_customdata=False)
    if Ms['uv']:
        uv = arr(Ms['uv']).reshape(-1, 2)
        layer = me.uv_layers.new(name='UVMap'); layer.data.foreach_set('uv', uv[idx].ravel())
    if Ms['col']:
        c = arr(Ms['col']).reshape(-1, 3)
        ca = me.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER')
        ca.data.foreach_set('color', np.concatenate([c[idx], np.ones((len(idx), 1), np.float32)], 1).ravel())
    if Ms['nrm']:
        nn = conv(arr(Ms['nrm']))
        me.normals_split_custom_set(nn[idx].tolist())
    me.materials.append(mats[Ms['mat']])
    ob = bpy.data.objects.new(f'o{k}_{Ms["name"]}', me); sc.collection.objects.link(ob)

# window: the world, seen only through the opening — snow below the horizon, sky above (live radiances)
rig = V['rig']
w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True
N = w.node_tree.nodes; Lk = w.node_tree.links
tc = N.new('ShaderNodeTexCoord'); sep = N.new('ShaderNodeSeparateXYZ'); Lk.new(tc.outputs['Generated'], sep.inputs['Vector'])
gt = N.new('ShaderNodeMath'); gt.operation = 'GREATER_THAN'; gt.inputs[1].default_value = 0.0; Lk.new(sep.outputs['Z'], gt.inputs[0])
mx = N.new('ShaderNodeMix'); mx.data_type = 'RGBA'
mx.inputs[6].default_value = (*rig['winSnow'], 1); mx.inputs[7].default_value = (*rig['winSky'], 1)
Lk.new(gt.outputs[0], mx.inputs['Factor'])
bg = N['Background']; Lk.new(mx.outputs[2], bg.inputs['Color']); bg.inputs['Strength'].default_value = 1.0

def light(name, p, c, r):
    mxv = max(c) if max(c) > 0 else 0
    if mxv <= 1e-6: return
    L = bpy.data.lights.new(name, 'POINT'); L.energy = 4 * math.pi * mxv; L.color = tuple(v / mxv for v in c); L.shadow_soft_size = r
    o = bpy.data.objects.new(name, L); q = conv(np.array(p, np.float32))[0]; o.location = tuple(q); sc.collection.objects.link(o)
for i in range(rig['fixN']):
    light(f'fix{i}', rig['fixW'][i], rig['fixC'][i], 0.015)
for i, cd in enumerate(rig['candles']):
    if cd['visible']: light(f'candle{i}', cd['p'], cd['c'], 0.006)

cam = V['camera']
M3 = np.array(cam['matrix'], np.float64).reshape(4, 4).T
C = np.array([[1, 0, 0, 0], [0, 0, -1, 0], [0, 1, 0, 0], [0, 0, 0, 1]], np.float64)
import mathutils
cd = bpy.data.cameras.new('cam'); cd.sensor_fit = 'VERTICAL'; cd.angle_y = math.radians(cam['fov']); cd.clip_start = 0.02
co = bpy.data.objects.new('cam', cd); co.matrix_world = mathutils.Matrix((C @ M3).tolist()); sc.collection.objects.link(co); sc.camera = co
bpy.ops.render.render(write_still=True)
print('rendered', out_p)
