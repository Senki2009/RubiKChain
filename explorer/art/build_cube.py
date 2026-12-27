"""Run in a fresh background Blender process with --factory-startup."""
from itertools import product
from pathlib import Path
import bpy
from mathutils import Vector

if not bpy.app.background:
    raise RuntimeError("Use a separate background process")
bpy.ops.wm.read_factory_settings(use_empty=True)
root = Path(__file__).resolve().parent
public = root.parent / "public"
public.mkdir(exist_ok=True)
scene = bpy.context.scene

def finish(name, rgb):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    mat.diffuse_color = (*rgb, 1)
    shader.inputs["Base Color"].default_value = mat.diffuse_color
    shader.inputs["Roughness"].default_value = .38
    return mat

paper = finish("Porcelain", (.88, .855, .80))
signal = finish("Signal", (.753, .044, .036))
graphite = finish("Graphite", (.016, .015, .014))
assembly = bpy.data.objects.new("State Assembly", None)
scene.collection.objects.link(assembly)
meshes = {}
for x, y, z in product(range(-1, 2), repeat=3):
    material = signal if x == 0 else paper
    if material not in meshes:
        bpy.ops.mesh.primitive_cube_add(size=.96)
        part = bpy.context.object
        part.data.materials.append(material)
        part.data.materials.append(graphite)
        # A recessed perimeter and narrow graphite seam frame each ceramic face.
        import bmesh
        bm = bmesh.new()
        bm.from_mesh(part.data)
        rim = bmesh.ops.inset_individual(bm, faces=list(bm.faces), thickness=.036, depth=.018)
        for f in rim["faces"]:
            f.material_index = 1
        bm.to_mesh(part.data)
        bm.free()
        bevel = part.modifiers.new("Rounded perimeter", "BEVEL")
        bevel.width = .022
        bevel.segments = 3
        bevel.angle_limit = .22
        bpy.ops.object.modifier_apply(modifier=bevel.name)
        part.data.name = material.name + " module"
        meshes[material] = part.data
    else:
        part = bpy.data.objects.new("Module", meshes[material])
        scene.collection.objects.link(part)
    part.name = f"Module_{x+1}{y+1}{z+1}"
    part.location = (x*1.15, y*1.15, z*1.15)
    part.parent = assembly

bpy.ops.object.camera_add(location=(6, -8, 5.6))
camera = bpy.context.object
camera.rotation_euler = (-camera.location).to_track_quat('-Z', 'Y').to_euler()
camera.data.type = 'ORTHO'
camera.data.ortho_scale = 6.3
scene.camera = camera
for pos, watts in [((-3,-4,7), 850), ((5,2,3), 340), ((1,5,6), 500)]:
    bpy.ops.object.light_add(type='AREA', location=pos)
    lamp = bpy.context.object
    lamp.rotation_euler = (-Vector(pos)).to_track_quat('-Z', 'Y').to_euler()
    lamp.data.energy = watts
    lamp.data.size = 5
scene.render.resolution_x = scene.render.resolution_y = 1024
scene.render.film_transparent = True
for area in bpy.context.screen.areas:
    if area.type == 'VIEW_3D':
        space = area.spaces.active
        space.shading.color_type = 'MATERIAL'
        space.overlay.show_overlays = False
        space.region_3d.view_rotation = camera.rotation_euler.to_quaternion()
        space.region_3d.view_distance = 8
        space.region_3d.view_perspective = 'ORTHO'
bpy.ops.object.select_all(action='DESELECT')
for obj in [assembly, *assembly.children]:
    obj.select_set(True)
bpy.context.view_layer.objects.active = assembly
assert len(assembly.children) == 27
bpy.ops.export_scene.gltf(filepath=str(public / "state-assembly.glb"), use_selection=True,
                          export_format="GLB", export_animations=False)
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(root / "State Assembly.blend"), compress=True)
