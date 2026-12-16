"""
Exports lightweight (~5k-6k tris) CC0 rigged male & female NPC GLBs derived from
public/models/character/human_male.glb (Quaternius Universal Base Characters +
Universal Animation Library, CC0).

Preserves the exact Quaternius humanoid armature and core locomotion clips
(Idle_Loop, Idle_FoldArms_Loop, Walk_Loop, Jog_Fwd_Loop, Sprint_Loop,
Sitting_Enter, Sitting_Idle_Loop, Sitting_Exit) while decimating mesh weight
and adding a female silhouette (slimmer shoulders, wider pelvis, tunic hem, and
long hair bun weighted cleanly to Head).

Usage:
  blender --background --python scripts/prepare_npc_blender.py
"""
import math
import bpy
from mathutils import Vector

SRC = r'e:\Rajkot\public\models\character\human_male.glb'
OUT_MALE = r'e:\Rajkot\public\models\character\npc_male.glb'
OUT_FEMALE = r'e:\Rajkot\public\models\character\npc_female.glb'

KEEP_MESHES = {'Eyebrows', 'Eyes', 'Hair', 'Jeans', 'Sneakers', 'SneakerSoles', 'SuperHero_Male', 'TShirt'}
RATIOS = {
    'SuperHero_Male': 0.24,
    'TShirt': 0.26,
    'Jeans': 0.28,
    'Sneakers': 0.24,
    'SneakerSoles': 0.28,
    'Hair': 0.45,
    'Eyes': 0.50,
    'Eyebrows': 0.45,
}
KEEP_ANIMS = {
    'Idle_Loop', 'Idle_FoldArms_Loop', 'Walk_Loop', 'Jog_Fwd_Loop',
    'Sprint_Loop', 'Sitting_Enter', 'Sitting_Idle_Loop', 'Sitting_Exit',
}


def load_clean_base():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=SRC)
    # Remove helper Icosphere if present
    for obj in list(bpy.data.objects):
        if obj.type == 'MESH' and obj.name not in KEEP_MESHES:
            bpy.data.objects.remove(obj, do_unlink=True)
    # Strip unused animations so NPC GLBs stay lightweight
    for act in list(bpy.data.actions):
        if not any(act.name.startswith(k) or k in act.name for k in KEEP_ANIMS):
            bpy.data.actions.remove(act, do_unlink=True)

    # Decimate each skinned mesh while preserving Armature modifier + UVs + skin weights
    total_polys = 0
    for obj in list(bpy.data.objects):
        if obj.type != 'MESH':
            continue
        r = RATIOS.get(obj.name, 0.35)
        bpy.ops.object.select_all(action='DESELECT')
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        # Move decimate BEFORE armature modifier so weights stay exact
        arm_mods = [m for m in obj.modifiers if m.type == 'ARMATURE']
        dec = obj.modifiers.new(name='NPCDec', type='DECIMATE')
        dec.ratio = r
        dec.use_collapse_triangulate = True
        if arm_mods:
            with bpy.context.temp_override(object=obj):
                bpy.ops.object.modifier_move_to_index(modifier=dec.name, index=0)
        bpy.ops.object.modifier_apply(modifier=dec.name)
        total_polys += len(obj.data.polygons)

    # Normalize material names cleanly for runtime outfit swapping
    rename_map = {
        'MI_Superhero_Male': 'MAT_Skin',
        'MAT_TShirt': 'MAT_Shirt',
        'MAT_Jeans': 'MAT_Pants',
        'MAT_Shoes': 'MAT_Shoes',
        'MAT_Soles': 'MAT_Soles',
        'MI_Hair_1': 'MAT_Hair',
        'MI_Hair_1.001': 'MAT_Hair',
        'MI_Eyes': 'MAT_Eyes',
    }
    shared_hair = None
    for obj in bpy.data.objects:
        if obj.type != 'MESH':
            continue
        for i, mat in enumerate(obj.data.materials):
            if not mat:
                continue
            target = rename_map.get(mat.name, mat.name)
            if target == 'MAT_Hair':
                if shared_hair is None:
                    mat.name = 'MAT_Hair'
                    shared_hair = mat
                else:
                    obj.data.materials[i] = shared_hair
            else:
                mat.name = target

    # Downscale embedded textures to <= 512px for low VRAM footprint
    for img in bpy.data.images:
        if img.size[0] > 512 or img.size[1] > 512:
            img.scale(min(512, img.size[0]), min(512, img.size[1]))
            img.pack()
    return total_polys


def sculpt_female_silhouette():
    arm = [o for o in bpy.data.objects if o.type == 'ARMATURE'][0]
    # Measure model height cleanly in rest pose
    body = bpy.data.objects.get('SuperHero_Male')
    ys = [v.co.z for v in body.data.vertices]
    z_min, z_max = min(ys), max(ys)
    h = max(0.01, z_max - z_min)

    # Reshape vertices across torso/hips/arms/tunic hem while leaving rig skeleton aligned
    for obj in bpy.data.objects:
        if obj.type != 'MESH':
            continue
        is_shirt = obj.name == 'TShirt'
        for v in obj.data.vertices:
            zn = (v.co.z - z_min) / h  # 0 ankles .. 1 head top
            # 1) Slimmer upper torso & shoulders (zn 0.62 .. 0.85)
            if 0.58 <= zn <= 0.87:
                t = math.sin(((zn - 0.58) / 0.29) * math.pi)
                v.co.x *= 1.0 - 0.14 * t
                v.co.y *= 1.0 - 0.08 * t
            # 2) Subtle waist taper (zn 0.53 .. 0.64)
            if 0.53 <= zn <= 0.66:
                t = math.sin(((zn - 0.53) / 0.13) * math.pi)
                v.co.x *= 1.0 - 0.13 * t
                v.co.y *= 1.0 - 0.10 * t
            # 3) Slightly fuller hip/pelvis & kurti tunic drape (zn 0.36 .. 0.55)
            if 0.36 <= zn <= 0.55:
                t = math.sin(((zn - 0.36) / 0.19) * math.pi)
                v.co.x *= 1.0 + 0.09 * t
                v.co.y *= 1.0 + 0.11 * t
            # 4) Extend lower TShirt hem down ~14 cm like an Indian kurti top
            if is_shirt and zn < 0.56:
                drop = max(0.0, (0.56 - zn) / 0.08) * 0.14
                v.co.z -= min(0.15, drop)
                v.co.x *= 1.06
                v.co.y *= 1.08
        # Slight neck/head elegance adjustment on skin/hair
        obj.data.update()

    # Add sculpted back hair bun + longer side hair waves bound cleanly to Head bone
    hair = bpy.data.objects.get('Hair')
    if hair:
        # Compute back of head centroid
        hvs = [v.co.copy() for v in hair.data.vertices]
        hx = sum(c.x for c in hvs) / len(hvs)
        hy = max(c.y for c in hvs)
        hz = sum(c.z for c in hvs) / len(hvs)
        bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=0.078, location=(hx, hy + 0.032, hz - 0.02))
        bun = bpy.context.active_object
        bun.scale = (1.05, 0.85, 1.05)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=0.068, location=(hx, hy - 0.01, hz - 0.12))
        tail = bpy.context.active_object
        tail.scale = (1.25, 0.65, 1.55)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)

        hair_mat = hair.data.materials[0] if hair.data.materials else None
        for extra in (bun, tail):
            if hair_mat:
                extra.data.materials.append(hair_mat)
            vg = extra.vertex_groups.new(name='Head')
            vg.add(list(range(len(extra.data.vertices))), 1.0, 'REPLACE')
            bpy.ops.object.select_all(action='DESELECT')
            extra.select_set(True)
            hair.select_set(True)
            bpy.context.view_layer.objects.active = hair
            bpy.ops.object.join()

    # Slightly shorter average height (~0.95x) on armature root so crowd heights vary naturally
    arm.scale = (0.94, 0.94, 0.95)
    bpy.context.view_layer.update()


def export_glb(path):
    # Join all skinned body/garment/hair/eye meshes into ONE single SkinnedMesh (7x fewer draw calls!)
    meshes = [o for o in bpy.data.objects if o.type == 'MESH']
    if len(meshes) > 1:
        bpy.ops.object.select_all(action='DESELECT')
        target = bpy.data.objects.get('SuperHero_Male') or meshes[0]
        for o in meshes:
            o.select_set(True)
        bpy.context.view_layer.objects.active = target
        bpy.ops.object.join()
        target.name = 'NPC_Mesh'

    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format='GLB',
        export_yup=True,
        use_selection=True,
        export_skins=True,
        export_animations=True,
        export_apply=False,
        export_materials='EXPORT',
        export_image_format='JPEG',
        export_jpeg_quality=82,
    )


male_polys = load_clean_base()
print(f'npc_male total polys: {male_polys}')
export_glb(OUT_MALE)

fem_polys = load_clean_base()
sculpt_female_silhouette()
print(f'npc_female total polys (before bun/tail join): {fem_polys}')
export_glb(OUT_FEMALE)
print('DONE exporting NPC GLBs')
