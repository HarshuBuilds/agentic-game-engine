import fs from 'node:fs';
import path from 'node:path';

export interface TemplateMeta {
  template_id: string;
  name: string;
  description: string;
  category: string;
}

export interface TemplateManifest {
  schema: string;
  version: number;
  project_name: string;
  template_id: string;
  created_at: string;
  engine_target: string;
}

interface TemplateDefinition {
  meta: TemplateMeta;
  files: Record<string, string>;
}

const PROJECT_GODOT_HEADER = `; Engine configuration file.
; It's best edited using the editor UI and not directly,
; since the parameters that go here are not all obvious.

config_version=5

[application]

config/name="__AGE_PROJECT_NAME__"
run/main_scene="res://scenes/main.tscn"
config/features=PackedStringArray("4.3","GL Compatibility")

[rendering]

renderer/rendering_method="gl_compatibility"
renderer/rendering_method.mobile="gl_compatibility"
`;

function inputAction(keycode: number): string {
  return `{
"deadzone": 0.5,
"events": [Object(InputEventKey,"resource_local_to_scene":false,"resource_name":"","device":-1,"window_id":0,"alt_pressed":false,"shift_pressed":false,"ctrl_pressed":false,"meta_pressed":false,"pressed":false,"keycode":0,"physical_keycode":${keycode},"key_label":0,"unicode":0,"location":0,"echo":false,"script":null)]
}`;
}

const SANDBOX_INPUT_SECTION = `
[input]

move_forward=${inputAction(87)}

move_back=${inputAction(83)}

move_left=${inputAction(65)}

move_right=${inputAction(68)}

jump=${inputAction(32)}
`;

const BLANK_2D_MAIN_GD = `extends Node2D
`;

const PLATFORMER_PLAYER_GD = `extends CharacterBody2D

const SPEED := 300.0
const JUMP_VELOCITY := -400.0
const GRAVITY := 980.0


func _physics_process(delta: float) -> void:
    if not is_on_floor():
        velocity.y += GRAVITY * delta

    if Input.is_action_just_pressed("ui_accept") and is_on_floor():
        velocity.y = JUMP_VELOCITY

    var direction := Input.get_axis("ui_left", "ui_right")
    if direction != 0.0:
        velocity.x = direction * SPEED
    else:
        velocity.x = move_toward(velocity.x, 0.0, SPEED)

    move_and_slide()
`;

const SANDBOX_PLAYER_GD = `extends CharacterBody3D

const MOVE_SPEED := 5.0
const JUMP_VELOCITY := 4.5
const GRAVITY := 9.8
const MOUSE_SENSITIVITY := 0.003


func _ready() -> void:
    Input.mouse_mode = Input.MOUSE_MODE_CAPTURED


func _unhandled_input(event: InputEvent) -> void:
    if event.is_action_pressed("ui_cancel"):
        Input.mouse_mode = Input.MOUSE_MODE_VISIBLE
        return
    var motion := event as InputEventMouseMotion
    if motion and Input.mouse_mode == Input.MOUSE_MODE_CAPTURED:
        rotate_y(-motion.relative.x * MOUSE_SENSITIVITY)


func _physics_process(delta: float) -> void:
    var direction := Vector3.ZERO
    if Input.is_action_pressed("move_forward"):
        direction.z -= 1.0
    if Input.is_action_pressed("move_back"):
        direction.z += 1.0
    if Input.is_action_pressed("move_left"):
        direction.x -= 1.0
    if Input.is_action_pressed("move_right"):
        direction.x += 1.0
    direction = direction.normalized()

    if not is_on_floor():
        velocity.y -= GRAVITY * delta

    velocity.x = direction.x * MOVE_SPEED
    velocity.z = direction.z * MOVE_SPEED

    if Input.is_action_just_pressed("jump") and is_on_floor():
        velocity.y = JUMP_VELOCITY

    move_and_slide()
`;

const TEMPLATES: Record<string, TemplateDefinition> = {
  blank_2d: {
    meta: {
      template_id: 'blank_2d',
      name: 'Blank 2D',
      description: 'Minimal empty 2D starter scene with a title label.',
      category: 'starter',
    },
    files: {
      'project.godot': PROJECT_GODOT_HEADER,
      'scenes/main.tscn': `[gd_scene load_steps=2 format=3 uid="uid://bqkageblank2dn"]

[ext_resource type="Script" path="res://scripts/main.gd" id="1_main"]

[node name="Main" type="Node2D"]
script = ExtResource("1_main")

[node name="Title" type="Label" parent="."]
offset_left = 40.0
offset_top = 40.0
offset_right = 480.0
offset_bottom = 96.0
text = "Agentic Game Engine"
`,
      'scripts/main.gd': BLANK_2D_MAIN_GD,
    },
  },
  platformer_2d: {
    meta: {
      template_id: 'platformer_2d',
      name: 'Platformer 2D',
      description: '2D side-scroller starter with ground, playable character, camera follow and jump physics.',
      category: 'genre',
    },
    files: {
      'project.godot': PROJECT_GODOT_HEADER,
      'scenes/main.tscn': `[gd_scene load_steps=5 format=3 uid="uid://bqkageplat2dmn"]

[ext_resource type="Script" path="res://scripts/player.gd" id="1_player"]
[ext_resource type="Script" path="res://scripts/main.gd" id="2_main"]

[sub_resource type="WorldBoundaryShape2D" id="WorldBoundaryShape2D_ground"]

[sub_resource type="RectangleShape2D" id="RectangleShape2D_player"]
size = Vector2(32, 48)

[node name="Main" type="Node2D"]
script = ExtResource("2_main")

[node name="Ground" type="StaticBody2D" parent="."]

[node name="CollisionShape2D" type="CollisionShape2D" parent="Ground"]
position = Vector2(0, 160)
shape = SubResource("WorldBoundaryShape2D_ground")

[node name="Player" type="CharacterBody2D" parent="."]
position = Vector2(0, 64)

[node name="SpritePlaceholder" type="Polygon2D" parent="Player"]
color = Color(0.35, 0.65, 1, 1)
polygon = PackedVector2Array(-16, -24, 16, -24, 16, 24, -16, 24)

[node name="CollisionShape2D" type="CollisionShape2D" parent="Player"]
shape = SubResource("RectangleShape2D_player")

[node name="Camera2D" type="Camera2D" parent="Player"]
position_smoothing_enabled = true
position_smoothing_speed = 8.0
`,
      'scripts/player.gd': PLATFORMER_PLAYER_GD,
      'scripts/main.gd': BLANK_2D_MAIN_GD,
    },
  },
  sandbox_3d: {
    meta: {
      template_id: 'sandbox_3d',
      name: 'Sandbox 3D',
      description: 'Third-person 3D sandbox with lit environment, floor mesh and controllable capsule character.',
      category: 'genre',
    },
    files: {
      'project.godot': `${PROJECT_GODOT_HEADER}${SANDBOX_INPUT_SECTION}`,
      'scenes/main.tscn': `[gd_scene load_steps=8 format=3 uid="uid://bqkagesand3dmn"]

[ext_resource type="Script" path="res://scripts/player_3d.gd" id="1_player"]
[ext_resource type="Script" path="res://scripts/main.gd" id="2_main"]

[sub_resource type="Environment" id="Environment_world"]
ambient_light_source = 2
ambient_light_color = Color(0.72, 0.76, 0.85, 1)
ambient_light_energy = 1.0

[sub_resource type="PlaneMesh" id="PlaneMesh_floor"]
size = Vector2(60, 60)

[sub_resource type="StandardMaterial3D" id="StandardMaterial3D_floor"]
albedo_color = Color(0.38, 0.44, 0.5, 1)

[sub_resource type="CapsuleMesh" id="CapsuleMesh_player"]
radius = 0.4
height = 1.8

[sub_resource type="CapsuleShape3D" id="CapsuleShape3D_player"]
radius = 0.4
height = 1.8

[node name="Main" type="Node3D"]
script = ExtResource("2_main")

[node name="WorldEnvironment" type="WorldEnvironment" parent="."]
environment = SubResource("Environment_world")

[node name="Sun" type="DirectionalLight3D" parent="."]
rotation = Vector3(-0.9, 0.6, 0)
shadow_enabled = true

[node name="Floor" type="MeshInstance3D" parent="."]
mesh = SubResource("PlaneMesh_floor")
surface_material_override/0 = SubResource("StandardMaterial3D_floor")

[node name="Player" type="CharacterBody3D" parent="."]
transform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 1.2, 0)
script = ExtResource("1_player")

[node name="MeshInstance3D" type="MeshInstance3D" parent="Player"]
mesh = SubResource("CapsuleMesh_player")

[node name="CollisionShape3D" type="CollisionShape3D" parent="Player"]
shape = SubResource("CapsuleShape3D_player")

[node name="CameraRig" type="SpringArm3D" parent="Player"]
transform = Transform3D(1, 0, 0, 0, 0.939373, 0.342951, 0, -0.342951, 0.939373, 0, 1.4, 0)
spring_length = 6.0
collision_mask = 0

[node name="Camera3D" type="Camera3D" parent="Player/CameraRig"]
current = true
fov = 70.0
`,
      'scripts/player_3d.gd': SANDBOX_PLAYER_GD,
      'scripts/main.gd': `extends Node3D
`,
    },
  },
};

function sanitizeProjectName(name: string): string {
  const cleaned = name.replace(/[\r\n\t"\\]/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.length > 0 ? cleaned.slice(0, 80) : 'Untitled Project';
}

function rewriteConfigName(godotContent: string, sanitizedName: string): string {
  return godotContent.replace(/^config\/name\s*=.*$/m, `config/name="${sanitizedName}"`);
}

export class TemplateManager {
  static listTemplates(): TemplateMeta[] {
    return Object.values(TEMPLATES).map((definition) => ({ ...definition.meta }));
  }

  static scaffoldTemplate(templateId: string, targetDir: string, projectName: string): TemplateManifest {
    const definition = TEMPLATES[templateId];
    if (!definition) {
      throw new Error(`Unknown template: ${templateId}`);
    }

    if (fs.existsSync(targetDir)) {
      const stats = fs.statSync(targetDir);
      if (!stats.isDirectory()) {
        throw new Error(`Target path is not a directory: ${targetDir}`);
      }
      if (fs.readdirSync(targetDir).length > 0) {
        throw new Error(`Target directory is not empty: ${targetDir}`);
      }
    } else {
      fs.mkdirSync(targetDir, { recursive: true });
    }

    const sanitizedName = sanitizeProjectName(projectName);
    for (const [relativePath, rawContent] of Object.entries(definition.files)) {
      const absolutePath = path.join(targetDir, ...relativePath.split('/'));
      fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
      const content =
        relativePath === 'project.godot' ? rewriteConfigName(rawContent, sanitizedName) : rawContent;
      fs.writeFileSync(absolutePath, content, 'utf8');
    }

    const manifest: TemplateManifest = {
      schema: 'age.project',
      version: 1,
      project_name: sanitizedName,
      template_id: templateId,
      created_at: new Date().toISOString(),
      engine_target: '4.3',
    };
    fs.writeFileSync(path.join(targetDir, 'project.age'), JSON.stringify(manifest, null, 2), 'utf8');
    return manifest;
  }
}
