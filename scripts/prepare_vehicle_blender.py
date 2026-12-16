"""
Prepares a raw CC0 single-mesh vehicle GLB in Blender 5.0 for Rajkot 3D Open World.

Produces a clean glTF binary with:
  - Real-world meter dimensions (+Z forward, +Y up in exported glTF)
  - Separate wheel objects with centered axle origins (Wheel_FL..RR, Wheel_F/R, or Wheel_F/RL/RR)
  - Clearcoat metallic paint boost on base Principled BSDF material
  - Named emissive materials: Headlamp, BrakeLamp, ReverseLamp, Indicator_L, Indicator_R
    (plus Siren_Red / Siren_Blue for emergency vehicles)
  - Fictional Gujarat HSRP number plate mesh (front & rear)
  - Decimated Body_LOD1 (~4k-6k tris)
  - Seat_Driver and Camera_Driver empties (hood/brow view for opaque-glass assets)

Usage:
  blender --background --python scripts/prepare_vehicle_blender.py -- <config.json>
"""
import sys
import json
import math
import bpy
import bmesh
from mathutils import Vector

args = sys.argv[sys.argv.index('--') + 1:]
cfg = json.loads(args[0]) if not args[0].endswith('.json') else json.load(open(args[0], 'r', encoding='utf-8'))

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=cfg['input'])

mesh_objs = [o for o in bpy.data.objects if o.type == 'MESH']
if not mesh_objs:
    raise RuntimeError('No mesh found in input GLB')

# Join if multiple source meshes
bpy.ops.object.select_all(action='DESELECT')
for o in mesh_objs:
    o.select_set(True)
bpy.context.view_layer.objects.active = mesh_objs[0]
if len(mesh_objs) > 1:
    bpy.ops.object.join()
body = bpy.context.view_layer.objects.active
body.name = 'Body_LOD0'

# Optional orientation fix so front faces Blender -Y (= glTF +Z) and wheels sit level
rot_x = math.radians(cfg.get('rotXDeg', 0))
rot_z = math.radians(cfg.get('rotZDeg', 0))
if abs(rot_x) > 1e-4 or abs(rot_z) > 1e-4:
    body.rotation_euler[0] += rot_x
    body.rotation_euler[2] += rot_z
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

# Compute raw bounds & normalize scale to exact target meters (width=X, length=Y, height=Z)
verts = [body.matrix_world @ v.co for v in body.data.vertices]
mins = Vector((min(v.x for v in verts), min(v.y for v in verts), min(v.z for v in verts)))
maxs = Vector((max(v.x for v in verts), max(v.y for v in verts), max(v.z for v in verts)))
dims = maxs - mins

target_len = cfg['length']
uniform = cfg.get('uniformScale', True)
if uniform:
    s = target_len / max(0.001, dims.y)
    sx, sy, sz = s, s, s
else:
    sx = cfg['width'] / max(0.001, dims.x)
    sy = target_len / max(0.001, dims.y)
    sz = cfg['height'] / max(0.001, dims.z)

# Center X/Y, place tire bottoms at Blender Z = -originY (so glTF chassis origin sits originY above road)
origin_y = cfg.get('chassisOriginY', 0.70)
cx = (mins.x + maxs.x) * 0.5
cy = (mins.y + maxs.y) * 0.5
min_z = mins.z

body.scale = (sx, sy, sz)
bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

# Recompute after scale
verts = [body.matrix_world @ v.co for v in body.data.vertices]
mins = Vector((min(v.x for v in verts), min(v.y for v in verts), min(v.z for v in verts)))
maxs = Vector((max(v.x for v in verts), max(v.y for v in verts), max(v.z for v in verts)))
cx = (mins.x + maxs.x) * 0.5
cy = (mins.y + maxs.y) * 0.5
body.location = Vector((-cx, -cy, -mins.z - origin_y))
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

# Recompute final Blender bounds (front = min_y, rear = max_y, bottom = -origin_y, top = max_z)
verts = [body.matrix_world @ v.co for v in body.data.vertices]
mins = Vector((min(v.x for v in verts), min(v.y for v in verts), min(v.z for v in verts)))
maxs = Vector((max(v.x for v in verts), max(v.y for v in verts), max(v.z for v in verts)))
print('Normalized Blender bounds min:', [round(x, 3) for x in mins], 'max:', [round(x, 3) for x in maxs])

# Boost clearcoat sheen slightly on source painted body material for realistic reflections
for mat in body.data.materials:
    if not mat or not mat.node_tree:
        continue
    for node in mat.node_tree.nodes:
        if node.type == 'BSDF_PRINCIPLED':
            if 'Coat Weight' in node.inputs:
                node.inputs['Coat Weight'].default_value = cfg.get('coatWeight', 0.48)
                node.inputs['Coat Roughness'].default_value = 0.14

# Helper to create emissive PBR materials matching VehicleAssets contract
def make_emissive_mat(name, base_rgb, emissive_rgb, strength=0.6):
    mat = bpy.data.materials.new(name=name)
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    if bsdf:
        bsdf.inputs['Base Color'].default_value = (*base_rgb, 1.0)
        bsdf.inputs['Roughness'].default_value = 0.18
        if 'Emission Color' in bsdf.inputs:
            bsdf.inputs['Emission Color'].default_value = (*emissive_rgb, 1.0)
            bsdf.inputs['Emission Strength'].default_value = strength
    return mat

mat_head = make_emissive_mat('Headlamp', (0.95, 0.96, 1.0), (1.0, 0.96, 0.85), 0.25)
mat_brake = make_emissive_mat('BrakeLamp', (0.72, 0.06, 0.06), (1.0, 0.08, 0.08), 0.25)
mat_rev = make_emissive_mat('ReverseLamp', (0.9, 0.92, 0.95), (1.0, 1.0, 1.0), 0.0)
mat_ind_l = make_emissive_mat('Indicator_L', (0.85, 0.48, 0.05), (1.0, 0.56, 0.04), 0.0)
mat_ind_r = make_emissive_mat('Indicator_R', (0.85, 0.48, 0.05), (1.0, 0.56, 0.04), 0.0)
mat_siren_r = make_emissive_mat('Siren_Red', (0.9, 0.05, 0.05), (1.0, 0.05, 0.05), 0.2) if cfg.get('emergency') else None
mat_siren_b = make_emissive_mat('Siren_Blue', (0.05, 0.35, 0.95), (0.08, 0.42, 1.0), 0.2) if cfg.get('emergency') else None

# Separate real wheel assemblies cleanly in Edit Mode to preserve 100% of UVs & PBR textures
wheel_objs = []
wheel_radius = cfg['wheelRadius']
wheel_half_w = cfg.get('wheelHalfWidth', 0.22)
wheel_defs = cfg['wheels']

for wd in wheel_defs:
    wname = wd['name']
    gx, gy, gz = wd['x'], wd['y'], wd['z']
    cgx = wd.get('cutX', gx)
    cgy = wd.get('cutY', gy)
    cgz = wd.get('cutZ', gz)
    # Convert glTF (x,y,z) -> Blender (x, -z, y)
    bx, by, bz = cgx, -cgz, cgy
    tx, ty, tz = gx, -gz, gy
    wr = wd.get('radius', wheel_radius)
    whw = wd.get('halfWidth', wheel_half_w)

    bpy.ops.object.select_all(action='DESELECT')
    body.select_set(True)
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='DESELECT')
    bpy.ops.object.mode_set(mode='OBJECT')

    selected_count = 0
    for poly in body.data.polygons:
        pc = poly.center
        if abs(pc.x - bx) <= whw and math.hypot(pc.y - by, pc.z - bz) <= wr * 1.04:
            poly.select = True
            selected_count += 1

    print(f'Wheel {wname}: selected {selected_count} polys around Blender ({bx:.2f},{by:.2f},{bz:.2f}) r={wr:.2f}')
    if selected_count >= 30:
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.separate(type='SELECTED')
        bpy.ops.object.mode_set(mode='OBJECT')
        new_objs = [o for o in bpy.context.selected_objects if o != body]
        if new_objs:
            wobj = new_objs[0]
            wobj.name = wname
            # Center wheel vertices on its actual cut axle, place node at target pivot
            cut_center = Vector((bx, by, bz))
            for v in wobj.data.vertices:
                v.co -= cut_center
            wobj.location = Vector((tx, ty, tz))
            wobj.data.update()
            wheel_objs.append(wobj)
    else:
        bpy.ops.mesh.primitive_cylinder_add(vertices=18, radius=wr * 0.94, depth=whw * 1.3, location=(tx, ty, tz), rotation=(0, math.pi / 2, 0))
        wobj = bpy.context.active_object
        wobj.name = wname
        tire_mat = bpy.data.materials.new(name=f'{wname}_Tire')
        bsdf = tire_mat.node_tree.nodes.get('Principled BSDF')
        if bsdf:
            bsdf.inputs['Base Color'].default_value = (0.06, 0.06, 0.07, 1.0)
            bsdf.inputs['Roughness'].default_value = 0.85
        wobj.data.materials.append(tire_mat)
        wheel_objs.append(wobj)

# Build Body_LOD1 via decimation (target <= 6000 tris) BEFORE adding crisp lamp quads & plates
bpy.ops.object.select_all(action='DESELECT')
body.select_set(True)
bpy.context.view_layer.objects.active = body
bpy.ops.object.duplicate(linked=False)
lod1 = bpy.context.active_object
lod1.name = 'Body_LOD1'
dec = lod1.modifiers.new(name='DecimateLOD1', type='DECIMATE')
target_polys = min(5600, max(2500, int(len(lod1.data.polygons) * 0.28)))
dec.ratio = min(0.95, target_polys / max(1, len(lod1.data.polygons)))
bpy.ops.object.modifier_apply(modifier=dec.name)
print('Body_LOD1 polys:', len(lod1.data.polygons))

# Helper to add flush surface-raycasted lamp lens panels (material-named for VehicleAssets animation!)
def add_lamp_box(parent, ray_target, name, gltf_pos, size_xyz, mat, ray_dir_gltf):
    gx, gy, gz = gltf_pos
    bx, by, bz = gx, -gz, gy
    dx, dy, dz = ray_dir_gltf[0], -ray_dir_gltf[2], ray_dir_gltf[1]
    sx, sy, sz = size_xyz[0], size_xyz[2], size_xyz[1]
    ray_dir = Vector((dx, dy, dz)).normalized()
    # Cast from outside the requested point inward toward the car body so curved lenses hug the shell
    origin = Vector((bx, by, bz)) - ray_dir * 0.65
    hit, loc, norm, _idx = ray_target.ray_cast(origin, ray_dir, distance=1.6)
    if hit:
        pos = loc + norm * (0.008)
        rot_quat = norm.to_track_quat('Y', 'Z')
        # For lamps hugging curved front/rear bumpers, make lens ultra-thin along its facing normal (local Y)
        sx_f = size_xyz[0]
        sz_f = size_xyz[1]
        sy_f = min(0.022, size_xyz[2])
    else:
        pos = Vector((bx, by, bz))
        rot_quat = (-ray_dir).to_track_quat('Y', 'Z')
        sx_f, sy_f, sz_f = sx, min(0.03, sy), sz
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=pos)
    o = bpy.context.active_object
    o.name = name
    o.rotation_mode = 'QUATERNION'
    o.rotation_quaternion = rot_quat
    o.scale = (sx_f, sy_f, sz_f)
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    # Slight edge bevel so lenses catch sunlight naturally rather than sharp cube edges
    bev = o.modifiers.new(name='Bev', type='BEVEL')
    bev.width = 0.006
    bev.segments = 1
    bpy.ops.object.modifier_apply(modifier=bev.name)
    o.data.materials.clear()
    o.data.materials.append(mat)
    bpy.ops.object.select_all(action='DESELECT')
    o.select_set(True)
    parent.select_set(True)
    bpy.context.view_layer.objects.active = parent
    bpy.ops.object.join()

# Build raycast reference copy BEFORE joining lamps into LOD0/LOD1
bpy.ops.object.select_all(action='DESELECT')
body.select_set(True)
bpy.context.view_layer.objects.active = body
bpy.ops.object.duplicate(linked=False)
ray_ref = bpy.context.active_object
bpy.context.view_layer.update()

# Add front/rear headlamps, brake lamps, reverse lamps, indicators to BOTH LOD0 and LOD1
for target_body in (body, lod1):
    for spec in cfg.get('headlamps', []):
        add_lamp_box(target_body, ray_ref, 'Lamp_H', spec['pos'], spec['size'], mat_head, spec.get('rayDir', [0, 0, -1]))
    for spec in cfg.get('brakelamps', []):
        add_lamp_box(target_body, ray_ref, 'Lamp_B', spec['pos'], spec['size'], mat_brake, spec.get('rayDir', [0, 0, 1]))
    for spec in cfg.get('reverselamps', []):
        add_lamp_box(target_body, ray_ref, 'Lamp_R', spec['pos'], spec['size'], mat_rev, spec.get('rayDir', [0, 0, 1]))
    for spec in cfg.get('indicatorsL', []):
        d = spec.get('rayDir', [0, 0, -1 if spec['pos'][2] > 0 else 1])
        add_lamp_box(target_body, ray_ref, 'Lamp_IL', spec['pos'], spec['size'], mat_ind_l, d)
    for spec in cfg.get('indicatorsR', []):
        d = spec.get('rayDir', [0, 0, -1 if spec['pos'][2] > 0 else 1])
        add_lamp_box(target_body, ray_ref, 'Lamp_IR', spec['pos'], spec['size'], mat_ind_r, d)
    if mat_siren_r and cfg.get('sirenRed'):
        add_lamp_box(target_body, ray_ref, 'Siren_R', cfg['sirenRed']['pos'], cfg['sirenRed']['size'], mat_siren_r, [0, -1, 0])
    if mat_siren_b and cfg.get('sirenBlue'):
        add_lamp_box(target_body, ray_ref, 'Siren_B', cfg['sirenBlue']['pos'], cfg['sirenBlue']['size'], mat_siren_b, [0, -1, 0])

# Add fictional Gujarat HSRP number plates (front & rear), surface-raycasted flush to bumper
plate_path = cfg.get('platePng')
if plate_path:
    plate_img = bpy.data.images.load(plate_path)
    plate_mat = bpy.data.materials.new(name='GujaratPlate')
    bsdf = plate_mat.node_tree.nodes.get('Principled BSDF')
    tex_node = plate_mat.node_tree.nodes.new('ShaderNodeTexImage')
    tex_node.image = plate_img
    plate_mat.node_tree.links.new(tex_node.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = 0.35

    for pdef in cfg.get('plates', []):
        gx, gy, gz = pdef['pos']
        pw, ph = pdef['w'], pdef['h']
        facing_front = pdef.get('front', True)
        bx, by, bz = gx, -gz, gy
        inward = Vector((0, 1 if facing_front else -1, 0))
        hit, loc, _norm, _idx = ray_ref.ray_cast(Vector((bx, by, bz)) - inward * 0.45, inward, distance=1.2)
        if hit and pdef.get('snap', True):
            # Pull 1.6 cm proud along outward facing axis so curved bumper center never clips plate corners
            p_loc = loc - inward * 0.016
        else:
            p_loc = Vector((bx, by, bz))
        bpy.ops.mesh.primitive_plane_add(size=1.0, location=p_loc)
        pl = bpy.context.active_object
        pl.rotation_euler = (math.pi / 2, 0, 0 if facing_front else math.pi)
        pl.scale = (pw, ph, 1.0)
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
        pl.data.materials.append(plate_mat)
        for target_body in (body, lod1):
            bpy.ops.object.select_all(action='DESELECT')
            pl.select_set(True)
            bpy.ops.object.duplicate(linked=False)
            dup = bpy.context.active_object
            target_body.select_set(True)
            bpy.context.view_layer.objects.active = target_body
            bpy.ops.object.join()
        bpy.data.objects.remove(pl, do_unlink=True)

# Optional solid painted cover patch (e.g. to cover garbled AI text on truck grill)
for patch in cfg.get('patches', []):
    gx, gy, gz = patch['pos']
    sx, sy, sz = patch['size']
    rgb = patch.get('rgb', [0.12, 0.14, 0.18])
    p_mat = bpy.data.materials.new(name='CleanPatch')
    bsdf = p_mat.node_tree.nodes.get('Principled BSDF')
    if bsdf:
        bsdf.inputs['Base Color'].default_value = (*rgb, 1.0)
        bsdf.inputs['Roughness'].default_value = 0.45
    bx, by, bz = gx, -gz, gy
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(bx, by, bz))
    o = bpy.context.active_object
    o.scale = (sx, sz, sy)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    o.data.materials.append(p_mat)
    for target_body in (body, lod1):
        bpy.ops.object.select_all(action='DESELECT')
        o.select_set(True)
        bpy.ops.object.duplicate(linked=False)
        target_body.select_set(True)
        bpy.context.view_layer.objects.active = target_body
        bpy.ops.object.join()
    bpy.data.objects.remove(o, do_unlink=True)

bpy.data.objects.remove(ray_ref, do_unlink=True)

# Cap oversized embedded source textures (keep plates sharp) for fast loading & RTX 4050 6 GB VRAM budget
max_tex = cfg.get('maxTexSize', 1024)
if max_tex:
    for img in bpy.data.images:
        if img.name and 'plate' in img.name.lower():
            continue
        if img.size[0] > max_tex or img.size[1] > max_tex:
            tw = min(max_tex, img.size[0])
            th = min(max_tex, img.size[1])
            img.scale(tw, th)
            img.pack()

# Direct scene empties for seat & driver eye (converted glTF -> Blender)
def add_empty(name, gltf_pos):
    gx, gy, gz = gltf_pos
    bpy.ops.object.empty_add(type='PLAIN_AXES', location=(gx, -gz, gy))
    e = bpy.context.active_object
    e.name = name
    return e

add_empty('Seat_Driver', cfg['seat'])
add_empty('Camera_Driver', cfg['eye'])

# Export clean binary GLB with exact direct scene children
bpy.ops.object.select_all(action='SELECT')
bpy.ops.export_scene.gltf(
    filepath=cfg['output'],
    export_format='GLB',
    export_yup=True,
    use_selection=True,
    export_apply=True,
    export_materials='EXPORT',
    export_image_format='JPEG',
    export_jpeg_quality=85,
)
print('Exported:', cfg['output'])
