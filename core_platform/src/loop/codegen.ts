import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Intent } from './intent_parser.js';
import type { ImplementationTask } from './planner.js';

export interface WriteResult {
  file: string;
  bytes: number;
}

function num(intent: Intent, key: string, fallback: number): number {
  const hit = intent.constraints.find((c) => c.startsWith(key + '='));
  if (!hit) return fallback;
  return parseFloat(hit.split('=')[1]) || fallback;
}

const EMPTY_SCENE = `[gd_scene format=3]

[node name="Main" type="Node2D"]
`;

export function playerGd(intent: Intent): string {
  const speed = num(intent, 'speed', 300);
  const jump = num(intent, 'jump_velocity', -400);
  const gravity = num(intent, 'gravity', 980);
  return `extends CharacterBody2D

const SPEED := ${speed}
const JUMP_VELOCITY := ${jump}
const GRAVITY := ${gravity}

func _physics_process(delta: float) -> void:
	if not is_on_floor():
		velocity.y += GRAVITY * delta
	if Input.is_action_just_pressed("ui_accept") and is_on_floor():
		velocity.y = JUMP_VELOCITY
	var direction := Input.get_axis("ui_left", "ui_right")
	if direction:
		velocity.x = direction * SPEED
	else:
		velocity.x = move_toward(velocity.x, 0, SPEED)
	move_and_slide()
`;
}

export function enemyGd(): string {
  return `extends Node2D

@export var patrol_distance := 120.0
@export var speed := 60.0
var _origin := Vector2.ZERO
var _dir := 1.0

func _ready() -> void:
	_origin = position

func _process(delta: float) -> void:
	position.x += _dir * speed * delta
	if abs(position.x - _origin.x) > patrol_distance:
		_dir *= -1.0
`;
}

export function coinGd(): string {
  return `extends Area2D

signal collected(value: int)

@export var value := 10

func _on_body_entered(body: Node2D) -> void:
	collected.emit(value)
	queue_free()
`;
}

export function hudGd(): string {
  return `extends CanvasLayer

var score := 0

func add_score(amount: int) -> void:
	score += amount
	var label := $ScoreLabel as Label
	label.text = "Score: %d" % score
`;
}

export function gameGd(): string {
  return `extends Node

var running := true

func _ready() -> void:
	print("Game started")

func stop() -> void:
	running = false
`;
}

function svgFor(name: string): string {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = h % 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="14" fill="hsl(${hue},70%,55%)"/></svg>\n`;
}

function lintGd(content: string, file: string): void {
  const issues: string[] = [];
  let parens = 0;
  let braces = 0;
  for (const ch of content) {
    if (ch === '(') parens++;
    else if (ch === ')') parens--;
    else if (ch === '{') braces++;
    else if (ch === '}') braces--;
    if (parens < -1 || braces < -1) break;
  }
  if (parens !== 0) issues.push(`unbalanced parentheses (${parens})`);
  if (braces !== 0) issues.push(`unbalanced braces (${braces})`);
  if (!/\bfunc\b/.test(content)) issues.push('no func definition found');
  if (issues.length > 0) throw new Error(`SyntaxCheckError in ${file}: ${issues.join('; ')}`);
}

export class CodeGenAgent {
  async implementTask(task: ImplementationTask, intent: Intent, projectRoot: string): Promise<WriteResult> {
    const target = path.join(projectRoot, task.target_file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const ext = path.extname(task.target_file).toLowerCase();
    let content: string;
    switch (path.basename(task.target_file)) {
      case 'player.gd':
        content = playerGd(intent);
        break;
      case 'enemy.gd':
        content = enemyGd();
        break;
      case 'coin.gd':
        content = coinGd();
        break;
      case 'hud.gd':
        content = hudGd();
        break;
      case 'game.gd':
        content = gameGd();
        break;
      case 'project.godot':
        content = this.patchProjectGodot(projectRoot);
        break;
      default:
        if (ext === '.svg') {
          content = svgFor(task.target_file);
        } else if (ext === '.tscn') {
          // Codegen has no scene editor yet: a placeholder would corrupt the
          // scaffolded scene, so keep the existing scene and only seed a
          // minimal valid one when the target does not exist.
          if (fs.existsSync(target) && fs.statSync(target).size > 0) {
            return { file: task.target_file, bytes: 0 };
          }
          content = EMPTY_SCENE;
        } else {
          // Unknown target types would be corrupted by any placeholder.
          return { file: task.target_file, bytes: 0 };
        }
    }
    if (target.endsWith('.gd')) lintGd(content, task.target_file);
    fs.writeFileSync(target, content, 'utf8');
    return { file: task.target_file, bytes: Buffer.byteLength(content) };
  }

  private patchProjectGodot(projectRoot: string): string {
    const p = path.join(projectRoot, 'project.godot');
    let content = '';
    if (fs.existsSync(p)) content = fs.readFileSync(p, 'utf8');
    if (!/run\/main_scene/.test(content)) {
      content += '\nrun/main_scene="res://scenes/main.tscn"\n';
    }
    return content;
  }
}
