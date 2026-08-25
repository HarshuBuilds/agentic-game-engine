import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TemplateManager } from '../src/templates/template_manager.js';

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'age-test-'));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function scaffold(templateId: string, projectName: string): string {
  const targetDir = path.join(tmpDir, projectName.replace(/\s+/g, '_').toLowerCase());
  TemplateManager.scaffoldTemplate(templateId, targetDir, projectName);
  return targetDir;
}

describe('TemplateManager.listTemplates', () => {
  it('exposes the three builtin templates', () => {
    const templates = TemplateManager.listTemplates();
    expect(templates).toHaveLength(3);
    const ids = templates.map((t) => t.template_id).sort();
    expect(ids).toEqual(['blank_2d', 'platformer_2d', 'sandbox_3d']);
    for (const template of templates) {
      expect(template.name).toBeTruthy();
      expect(template.description).toBeTruthy();
      expect(template.category).toBeTruthy();
    }
  });
});

describe('TemplateManager.scaffoldTemplate', () => {
  it('scaffolds platformer_2d with manifest and rewritten project name', () => {
    const dir = scaffold('platformer_2d', 'Rocket Runner');
    const godotPath = path.join(dir, 'project.godot');
    expect(fs.existsSync(godotPath)).toBe(true);
    expect(fs.existsSync(path.join(dir, 'scenes', 'main.tscn'))).toBe(true);
    expect(fs.existsSync(path.join(dir, 'scripts', 'player.gd'))).toBe(true);
    expect(fs.existsSync(path.join(dir, 'scripts', 'main.gd'))).toBe(true);

    const godot = fs.readFileSync(godotPath, 'utf8');
    expect(godot).toContain('config_version=5');
    expect(godot).toContain('config/name="Rocket Runner"');
    expect(godot).toContain('run/main_scene="res://scenes/main.tscn"');
    expect(godot).toContain('config/features=PackedStringArray("4.3","GL Compatibility")');

    const scene = fs.readFileSync(path.join(dir, 'scenes', 'main.tscn'), 'utf8');
    expect(scene).toContain('CharacterBody2D');
    expect(scene).toContain('WorldBoundaryShape2D');
    expect(scene).toContain('Camera2D');

    const playerScript = fs.readFileSync(path.join(dir, 'scripts', 'player.gd'), 'utf8');
    expect(playerScript).toContain('300.0');
    expect(playerScript).toContain('-400.0');
    expect(playerScript).toContain('980.0');

    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'project.age'), 'utf8')) as Record<string, unknown>;
    expect(manifest).toMatchObject({
      schema: 'age.project',
      version: 1,
      project_name: 'Rocket Runner',
      template_id: 'platformer_2d',
      engine_target: '4.3',
    });
    expect(typeof manifest.created_at).toBe('string');
  });

  it('scaffolds blank_2d with a label root scene', () => {
    const dir = scaffold('blank_2d', 'Empty Start');
    const scene = fs.readFileSync(path.join(dir, 'scenes', 'main.tscn'), 'utf8');
    expect(scene).toContain('type="Node2D"');
    expect(scene).toContain('"Agentic Game Engine"');
    expect(fs.existsSync(path.join(dir, 'project.age'))).toBe(true);
  });

  it('scaffolds sandbox_3d with lights, environment and 3D player script', () => {
    const dir = scaffold('sandbox_3d', 'World Box');
    const scene = fs.readFileSync(path.join(dir, 'scenes', 'main.tscn'), 'utf8');
    expect(scene).toContain('Node3D');
    expect(scene).toContain('DirectionalLight3D');
    expect(scene).toContain('shadow_enabled = true');
    expect(scene).toContain('Environment');
    expect(scene).toContain('SpringArm3D');
    expect(scene).toContain('CapsuleMesh');
    expect(fs.existsSync(path.join(dir, 'scripts', 'player_3d.gd'))).toBe(true);

    const player = fs.readFileSync(path.join(dir, 'scripts', 'player_3d.gd'), 'utf8');
    expect(player).toContain('Input.is_action_pressed("move_forward")');
    expect(player).toContain('rotate_y');

    const godot = fs.readFileSync(path.join(dir, 'project.godot'), 'utf8');
    expect(godot).toContain('config/name="World Box"');
  });

  it('allows scaffolding into an existing empty directory', () => {
    const emptyDir = path.join(tmpDir, 'empty-target');
    fs.mkdirSync(emptyDir);
    expect(() => TemplateManager.scaffoldTemplate('blank_2d', emptyDir, 'Into Empty')).not.toThrow();
    expect(fs.existsSync(path.join(emptyDir, 'project.age'))).toBe(true);
  });

  it('rejects scaffolding into a non-empty directory', () => {
    const occupied = path.join(tmpDir, 'occupied');
    fs.mkdirSync(occupied);
    fs.writeFileSync(path.join(occupied, 'keep.txt'), 'data', 'utf8');
    expect(() => TemplateManager.scaffoldTemplate('blank_2d', occupied, 'Nope')).toThrow(/not empty/i);
  });

  it('rejects a file path as target', () => {
    const filePath = path.join(tmpDir, 'plain.txt');
    fs.writeFileSync(filePath, 'x', 'utf8');
    expect(() => TemplateManager.scaffoldTemplate('blank_2d', filePath, 'Nope')).toThrow(/not a directory/i);
  });

  it('rejects unknown template ids', () => {
    const target = path.join(tmpDir, 'never-created');
    expect(() => TemplateManager.scaffoldTemplate('nope_9000', target, 'Nope')).toThrow(/unknown template/i);
    expect(fs.existsSync(target)).toBe(false);
  });
});
