import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { makeFixtureTree } from './helpers.js';

const fx = makeFixtureTree();

describe('config', () => {
  it('applies the documented defaults', () => {
    const c = loadConfig({ WEB_DIST: fx.webDist, PACKS_DIR: fx.packsDir });
    expect(c.port).toBe(8080);
    expect(c.provider).toBe('anthropic');
    expect(c.modelSmall).toBe('claude-haiku-5-5');
    expect(c.modelStrong).toBe('claude-sonnet-5-5');
    expect(c.allowanceDaily).toBe(40);
    expect(c.allowanceMonthly).toBe(400);
    expect(c.allowanceDeployment).toBe(20000);
    expect(c.modelProviderKey).toBeUndefined();
    expect(c.themeDir).toBeUndefined();
    expect(c.guideDir).toBeUndefined();
    expect(c.keySource).toBeUndefined();
    expect(c.logLevel).toBe('info');
  });

  it('names the offending variable on an invalid value', () => {
    expect(() => loadConfig({ WEB_DIST: fx.webDist, PACKS_DIR: fx.packsDir, ALLOWANCE_DAILY: 'lots' })).toThrow(/ALLOWANCE_DAILY/);
    expect(() => loadConfig({ WEB_DIST: fx.webDist, PACKS_DIR: fx.packsDir, PORT: '0' })).toThrow(/PORT/);
    expect(() => loadConfig({ WEB_DIST: fx.webDist, PACKS_DIR: fx.packsDir, PROVIDER: 'mystery' })).toThrow(/PROVIDER/);
    expect(() => loadConfig({ WEB_DIST: fx.webDist, PACKS_DIR: fx.packsDir, LOG_LEVEL: 'loud' })).toThrow(/LOG_LEVEL/);
    expect(() => loadConfig({ WEB_DIST: fx.webDist, PACKS_DIR: fx.packsDir, THEME_DIR: '/nowhere/theme' })).toThrow(/THEME_DIR/);
    expect(() => loadConfig({ WEB_DIST: fx.webDist, PACKS_DIR: fx.packsDir, GUIDE_DIR: '/nowhere/guide' })).toThrow(/GUIDE_DIR/);
    expect(() => loadConfig({ WEB_DIST: fx.webDist, PACKS_DIR: fx.packsDir, GUIDE_DIR: ' ' })).toThrow(/GUIDE_DIR/);
    expect(() => loadConfig({ WEB_DIST: fx.webDist, PACKS_DIR: '/nowhere/packs' })).toThrow(/PACKS_DIR/);
    expect(() => loadConfig({ WEB_DIST: fx.webDist, PACKS_DIR: fx.packsDir, KEY_SOURCE: '/nowhere/key-source.mjs' })).toThrow(/KEY_SOURCE/);
    expect(() => loadConfig({ WEB_DIST: fx.webDist, PACKS_DIR: fx.packsDir, KEY_SOURCE: ' ' })).toThrow(/KEY_SOURCE/);
  });

  it('switches model defaults with the provider and lets env override them', () => {
    const g = loadConfig({ WEB_DIST: fx.webDist, PACKS_DIR: fx.packsDir, PROVIDER: 'gemini' });
    expect(g.modelSmall).toBe('gemini-3.8-flash');
    const o = loadConfig({ WEB_DIST: fx.webDist, PACKS_DIR: fx.packsDir, PROVIDER: 'openai', MODEL_STRONG: 'custom-strong' });
    expect(o.modelSmall).toBe('gpt-6-luna');
    expect(o.modelStrong).toBe('custom-strong');
  });

  it('reads KEY_SOURCE as a path to a module and leaves MODEL_PROVIDER_KEY as it is', () => {
    const file = path.join(fx.root, 'source.mjs');
    writeFileSync(file, 'export default () => ({});');
    const c = loadConfig({ WEB_DIST: fx.webDist, PACKS_DIR: fx.packsDir, KEY_SOURCE: file, MODEL_PROVIDER_KEY: 'fake-env-key-0000' });
    expect(c.keySource).toBe(file);
    expect(c.modelProviderKey).toBe('fake-env-key-0000');
  });
});
