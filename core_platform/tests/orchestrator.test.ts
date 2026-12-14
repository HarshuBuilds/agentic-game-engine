import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AgenticPlatformOrchestrator } from '../src/index.js';

let tmpDir: string;
let orchestrator: AgenticPlatformOrchestrator;
let baseUrl: string;

beforeEach(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'age-test-'));
  orchestrator = new AgenticPlatformOrchestrator({
    dbPath: path.join(tmpDir, 'engine.db'),
    port: 0,
  });
  const port = await orchestrator.start();
  baseUrl = `http://127.0.0.1:${port}`;
});

afterEach(async () => {
  await orchestrator.stop();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('DesktopServer REST API', () => {
  it('reports health', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('lists builtin templates', async () => {
    const res = await fetch(`${baseUrl}/api/templates`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { templates: Array<Record<string, unknown>> };
    expect(body.templates).toHaveLength(3);
    for (const template of body.templates) {
      expect(Object.keys(template).sort()).toEqual(['category', 'description', 'name', 'template_id']);
    }
  });

  it('runs the full create/list/patch/delete project flow', async () => {
    const createRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Flow Project',
        path: path.join(tmpDir, 'flow-project'),
        templateId: 'platformer_2d',
        description: 'created via API',
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { project: Record<string, unknown> };
    const projectId = String(created.project.project_id);
    expect(projectId).toBeTruthy();
    expect(created.project.template_used).toBe('platformer_2d');
    expect(created.project.engine_version).toBe('4.7');
    expect(fs.existsSync(path.join(tmpDir, 'flow-project', 'project.age'))).toBe(true);

    const listRes = await fetch(`${baseUrl}/api/projects`);
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { projects: Array<Record<string, unknown>> };
    expect(listBody.projects).toHaveLength(1);
    expect(listBody.projects[0].is_missing).toBe(false);

    const patchRes = await fetch(`${baseUrl}/api/projects/${projectId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Renamed Project', is_favorite: true }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as { project: Record<string, unknown> };
    expect(patched.project.name).toBe('Renamed Project');
    expect(patched.project.is_favorite).toBe(1);

    const recentRes = await fetch(`${baseUrl}/api/projects/${projectId}/recent`);
    expect(recentRes.status).toBe(200);
    expect(await recentRes.json()).toEqual({ files: [] });

    const touchRes = await fetch(`${baseUrl}/api/projects/${projectId}/touch`, { method: 'POST' });
    expect(touchRes.status).toBe(200);
    expect(await touchRes.json()).toEqual({ ok: true });

    const deleteRes = await fetch(`${baseUrl}/api/projects/${projectId}`, { method: 'DELETE' });
    expect(deleteRes.status).toBe(200);
    expect(await deleteRes.json()).toEqual({ ok: true });

    const afterList = (await (await fetch(`${baseUrl}/api/projects`)).json()) as {
      projects: Array<Record<string, unknown>>;
    };
    expect(afterList.projects).toHaveLength(0);
  });

  it('rejects invalid project payloads with 400', async () => {
    const missingName = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '', path: path.join(tmpDir, 'x') }),
    });
    expect(missingName.status).toBe(400);
    expect(((await missingName.json()) as { error: string }).error).toBeTruthy();

    const badTemplate = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Y', path: path.join(tmpDir, 'y'), templateId: 'missing_template' }),
    });
    expect(badTemplate.status).toBe(400);
    expect(((await badTemplate.json()) as { error: string }).error).toMatch(/unknown template/i);
  });

  it('returns and updates preferences', async () => {
    const initial = await fetch(`${baseUrl}/api/preferences`);
    expect(initial.status).toBe(200);
    const before = (await initial.json()) as { preferences: Record<string, unknown> };
    expect(before.preferences.theme).toBe('dark');

    const updated = await fetch(`${baseUrl}/api/preferences`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ theme: 'light', auto_save: false }),
    });
    expect(updated.status).toBe(200);
    const after = (await updated.json()) as { preferences: Record<string, unknown> };
    expect(after.preferences).toEqual({
      theme: 'light',
      default_project_path: null,
      auto_save: false,
      telemetry_enabled: false,
    });
  });

  it('404s when revealing an unknown project', async () => {
    const res = await fetch(`${baseUrl}/api/projects/does-not-exist/reveal`, { method: 'POST' });
    expect(res.status).toBe(404);
  });

  it('delete with unknown id still reports ok', async () => {
    const res = await fetch(`${baseUrl}/api/projects/nope`, { method: 'DELETE' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });
});
