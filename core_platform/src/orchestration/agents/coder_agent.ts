import { BaseAgent } from './base_agent.js';
import type { TaskAssignmentPayload } from '../protocol.js';
import { lintGdScript } from './qa_agent.js';

const CODER_SYSTEM_PROMPT = [
  'You are an expert Godot 4 GDScript programmer.',
  'Write clean, valid Godot 4.x GDScript (.gd) with tab indentation.',
  'Output only the GDScript code (no markdown fences or prose).',
].join(' ');

export class CoderAgent extends BaseAgent {
  readonly role = 'coder';

  protected async performTask(payload: TaskAssignmentPayload): Promise<string[]> {
    if (payload.task_id.startsWith('FIX_BUG_') || /AUTO-FIX/.test(payload.description)) {
      return this.performFixTask(payload);
    }
    return this.performGenerationTask(payload);
  }

  private async tryLlmGdScript(prompt: string): Promise<string | null> {
    if (!this.llmClient) return null;
    try {
      const raw = await this.llmClient.complete(
        [
          { role: 'system', content: CODER_SYSTEM_PROMPT },
          { role: 'user', content: prompt },
        ],
        { temperature: 0.2 },
      );
      const cleaned = stripCodeFence(raw);
      if (!cleaned || lintGdScript(cleaned).length > 0) return null;
      return cleaned;
    } catch {
      return null;
    }
  }

  private async performGenerationTask(payload: TaskAssignmentPayload): Promise<string[]> {
    const text = payload.description.toLowerCase();
    const artifacts: string[] = [];
    const contextHeader = buildContextHeader(payload);

    if (this.llmClient) {
      const targetFiles = extractGdPaths(payload.description);
      const primaryPath = targetFiles[0] ?? 'scripts/player.gd';
      const generated = await this.tryLlmGdScript(
        `Task: ${payload.description}\nModule: ${payload.module}\nTarget file: ${primaryPath}\nExpected deliverables: ${payload.expected_deliverables.join(', ')}${contextHeader ? `\nContext:\n${contextHeader}` : ''}`,
      );
      if (generated) {
        await this.runToolOk('fs_write_file', { path: primaryPath, content: generated });
        return [primaryPath];
      }
    }

    if (/player|movement|platformer|character|rpg|shooter/.test(text)) {
      const withCoins = /coin|collect|pickup|star/.test(text);
      await this.runToolOk('fs_write_file', {
        path: 'scripts/player.gd',
        content: playerScript(withCoins, contextHeader),
      });
      artifacts.push('scripts/player.gd');
    }
    if (/enemy|monster|mob|patrol|combat/.test(text)) {
      await this.runToolOk('fs_write_file', { path: 'scripts/enemy.gd', content: enemyScript() });
      artifacts.push('scripts/enemy.gd');
    }
    if (/save|persist|checkpoint/.test(text)) {
      await this.runToolOk('fs_write_file', { path: 'scripts/save_system.gd', content: saveSystemScript() });
      artifacts.push('scripts/save_system.gd');
    }
    if (/\bmenu\b|main menu/.test(text)) {
      await this.runToolOk('fs_write_file', { path: 'scripts/main_menu.gd', content: mainMenuScript() });
      artifacts.push('scripts/main_menu.gd');
    }
    if (/settings|options/.test(text)) {
      await this.runToolOk('fs_write_file', { path: 'scripts/settings_menu.gd', content: settingsMenuScript() });
      artifacts.push('scripts/settings_menu.gd');
    }
    if (artifacts.length === 0) {
      await this.runToolOk('fs_write_file', {
        path: 'scripts/player.gd',
        content: playerScript(false, contextHeader),
      });
      artifacts.push('scripts/player.gd');
    }
    return artifacts;
  }

  private async performFixTask(payload: TaskAssignmentPayload): Promise<string[]> {
    const files = extractGdPaths(payload.description);
    const artifacts: string[] = [];
    for (const file of files) {
      const read = await this.runTool('fs_read_file', { path: file });
      const content = read.ok ? extractOutputText(read.output) : null;
      const lintErrors = content === null ? ['file missing'] : lintGdScript(content);
      if (lintErrors.length > 0) {
        let fixed: string | null = null;
        if (this.llmClient) {
          fixed = await this.tryLlmGdScript(
            `Fix the following GDScript file (${file}).\nIssues: ${lintErrors.join('; ')}\nTask description: ${payload.description}\n\nCurrent content:\n${content ?? '(empty)'}`,
          );
        }
        await this.runToolOk('fs_write_file', { path: file, content: fixed ?? stubScript() });
        artifacts.push(file);
      }
    }
    return artifacts;
  }
}

function stripCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const match = /^```(?:gdscript|gd)?\s*\n([\s\S]*?)\n```$/i.exec(trimmed);
  return (match ? match[1] : trimmed).trim();
}

export function extractGdPaths(description: string): string[] {
  const matches = description.match(/[\w.\-/\\]+\.gd\b/g) ?? [];
  return [...new Set(matches.map((m) => m.replace(/\\/g, '/')))];
}

function extractOutputText(output: unknown): string | null {
  if (typeof output === 'string') return output;
  if (output && typeof output === 'object' && 'content' in output) {
    const value = (output as Record<string, unknown>).content;
    if (typeof value === 'string') return value;
  }
  return null;
}

function buildContextHeader(payload: TaskAssignmentPayload): string {
  const entries = Object.entries(payload.dependencies_outputs);
  if (entries.length === 0) return '';
  const lines = entries.map(([taskId, outputs]) => `# upstream ${taskId}: ${outputs}`);
  return ['', '# Derived from upstream task outputs:', ...lines, ''].join('\n');
}

const T = '\t';

export function playerScript(withCoins: boolean, contextHeader = ''): string {
  const coinParts = withCoins
    ? [
        '',
        'signal coin_collected(total: int)',
        '',
        'var coin_count: int = 0',
        '',
        `func _on_coin_area_entered(_area: Area2D) -> void:`,
        `${T}coin_count += 1`,
        `${T}coin_collected.emit(coin_count)`,
        '',
        'func respawn() -> void:',
        `${T}global_position = spawn_point`,
        `${T}velocity = Vector2.ZERO`,
        '',
      ]
    : [];
  return [
    'extends CharacterBody2D',
    contextHeader,
    'const SPEED := 220.0',
    'const JUMP_VELOCITY := -420.0',
    'const GRAVITY := 1200.0',
    '',
    'var spawn_point: Vector2 = Vector2.ZERO',
    ...coinParts,
    'func _ready() -> void:',
    `${T}spawn_point = global_position`,
    '',
    'func _physics_process(delta: float) -> void:',
    `${T}if not is_on_floor():`,
    `${T}${T}velocity.y += GRAVITY * delta`,
    `${T}if Input.is_action_just_pressed("ui_accept") and is_on_floor():`,
    `${T}${T}velocity.y = JUMP_VELOCITY`,
    `${T}var direction := Input.get_axis("ui_left", "ui_right")`,
    `${T}if direction != 0.0:`,
    `${T}${T}velocity.x = direction * SPEED`,
    `${T}else:`,
    `${T}${T}velocity.x = move_toward(velocity.x, 0.0, SPEED * delta)`,
    `${T}move_and_slide()`,
    '',
  ].join('\n');
}

export function enemyScript(): string {
  return [
    'extends CharacterBody2D',
    '',
    '@export var patrol_distance: float = 96.0',
    '@export var speed: float = 60.0',
    '',
    'var _origin: Vector2',
    'var _direction: int = 1',
    '',
    'func _ready() -> void:',
    `${T}_origin = global_position`,
    '',
    'func _physics_process(_delta: float) -> void:',
    `${T}var offset := global_position.x - _origin.x`,
    `${T}if offset >= patrol_distance:`,
    `${T}${T}_direction = -1`,
    `${T}elif offset <= -patrol_distance:`,
    `${T}${T}_direction = 1`,
    `${T}velocity = Vector2(float(_direction) * speed, 0.0)`,
    `${T}move_and_slide()`,
    `${T}if is_on_wall():`,
    `${T}${T}_direction *= -1`,
    '',
  ].join('\n');
}

export function saveSystemScript(): string {
  return [
    'extends Node',
    '',
    'const SAVE_PATH := "user://savegame.json"',
    '',
    'static func save_game(data: Dictionary) -> bool:',
    `${T}var file := FileAccess.open(SAVE_PATH, FileAccess.WRITE)`,
    `${T}if file == null:`,
    `${T}${T}return false`,
    `${T}file.store_string(JSON.stringify(data, "\\t"))`,
    `${T}file.close()`,
    `${T}return true`,
    '',
    'static func load_game() -> Dictionary:',
    `${T}if not FileAccess.file_exists(SAVE_PATH):`,
    `${T}${T}return {}`,
    `${T}var file := FileAccess.open(SAVE_PATH, FileAccess.READ)`,
    `${T}if file == null:`,
    `${T}${T}return {}`,
    `${T}var parsed = JSON.parse_string(file.get_as_text())`,
    `${T}file.close()`,
    `${T}if typeof(parsed) == TYPE_DICTIONARY:`,
    `${T}${T}return parsed`,
    `${T}return {}`,
    '',
  ].join('\n');
}

export function mainMenuScript(): string {
  return [
    'extends Control',
    '',
    'func _ready() -> void:',
    `${T}var play_button := get_node_or_null("PlayButton")`,
    `${T}if play_button != null:`,
    `${T}${T}(play_button as Button).pressed.connect(_on_play_pressed)`,
    '',
    'func _on_play_pressed() -> void:',
    `${T}get_tree().change_scene_to_file("res://scenes/main.tscn")`,
    '',
  ].join('\n');
}

export function settingsMenuScript(): string {
  return [
    'extends Control',
    '',
    'func _ready() -> void:',
    `${T}var slider := get_node_or_null("VolumeSlider")`,
    `${T}if slider != null:`,
    `${T}${T}(slider as HSlider).value_changed.connect(_on_volume_changed)`,
    '',
    'func _on_volume_changed(value: float) -> void:',
    `${T}AudioServer.set_bus_volume_db(0, linear_to_db(value))`,
    '',
  ].join('\n');
}

export function stubScript(): string {
  return [
    'extends Node',
    '',
    '# Placeholder written by the automated QA fix cycle.',
    '# Original file failed lint checks and was replaced with a safe stub.',
    '',
    'func _ready() -> void:',
    `${T}pass`,
    '',
  ].join('\n');
}
