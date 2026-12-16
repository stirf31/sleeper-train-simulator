import bpy, numpy as np
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene; sc.render.engine = 'CYCLES'; sc.cycles.samples = 64; sc.cycles.device = 'CPU'
sc.render.resolution_x = sc.render.resolution_y = 32
sc.world = bpy.data.worlds.new('w'); sc.world.use_nodes = True; sc.world.node_tree.nodes['Background'].inputs[1].default_value = 0
sc.view_settings.view_transform = 'Standard'; sc.view_settings.look = 'None'; sc.view_settings.exposure = 0; sc.view_settings.gamma = 1
sc.display_settings.display_device = 'sRGB'
sc.cycles.max_bounces = 0
bpy.ops.mesh.primitive_plane_add(size=0.2)
m = bpy.data.materials.new('w'); m.use_nodes = True; bsdf = m.node_tree.nodes['Principled BSDF']
bsdf.inputs['Base Color'].default_value = (1, 1, 1, 1); bsdf.inputs['Roughness'].default_value = 1
bsdf.inputs['Specular IOR Level'].default_value = 0
bpy.context.object.data.materials.append(m)
L = bpy.data.lights.new('L', 'POINT'); L.energy = 4 * np.pi; L.shadow_soft_size = 0.001
o = bpy.data.objects.new('L', L); o.location = (0, 0, 1); sc.collection.objects.link(o)
cd = bpy.data.cameras.new('c'); cd.type = 'ORTHO'; cd.ortho_scale = 0.1
c = bpy.data.objects.new('c', cd); c.location = (0, 0, 0.5); sc.collection.objects.link(c); sc.camera = c
sc.render.image_settings.file_format = 'OPEN_EXR'; sc.render.filepath = '/tmp/calib.exr'
bpy.ops.render.render(write_still=True)
img = bpy.data.images.load('/tmp/calib.exr'); px = np.array(img.pixels[:]).reshape(-1, 4)
print('point P=4pi W ->', px[:, 0].mean(), ' three expects 1/pi =', 1 / np.pi)
# emission plane strength 1 seen directly
