import { describe, expect, it, vi } from 'vitest';
import { SkillRegistryService, type SkillDefinition } from '../../../src/skills/skill-registry.service';

// Vitest's VM cannot execute the CJS-to-ESM new Function bridge.
vi.mock('../../../src/artifacts/load-ppt-package', () => ({
  loadPptPackage: () => import('@harness/ai-ppt'),
}));

const demoSkill: SkillDefinition = {
  name: 'demo-skill',
  description: 'Demo skill for unit tests',
  version: '1.0.0',
  source: 'bundled/system',
  modelCallable: true,
  instructions: 'Follow the demo instructions.',
};

describe('SkillRegistryService', () => {
  it('lists registered metadata without instructions', () => {
    const registry = new SkillRegistryService();
    // Bundled skills ship with the app; assert on the registered one instead of
    // assuming an empty catalog.
    expect(registry.list().map((entry) => entry.name)).not.toContain('demo-skill');
    registry.register(demoSkill);
    const [entry] = registry.list('demo');
    expect(entry).toMatchObject({ name: 'demo-skill', source: 'bundled/system' });
    expect(entry).not.toHaveProperty('instructions');
    const skill = registry.read(entry!.name, entry!.version);
    expect(registry.render(skill)).toContain('<skill_content name="demo-skill"');
  });

  it('rejects unknown and mismatched versions', () => {
    const registry = new SkillRegistryService();
    registry.register(demoSkill);
    expect(() => registry.read('missing')).toThrow('SKILL_NOT_FOUND');
    expect(() => registry.read('demo-skill', '9.0.0')).toThrow('SKILL_VERSION_MISMATCH');
  });

  it('matches multi-word queries across name and description', () => {
    const registry = new SkillRegistryService();
    registry.register(demoSkill);
    expect(registry.list('demo unit').map((entry) => entry.name)).toEqual(['demo-skill']);
  });
});

it('injects only trusted PPT guidance in explicit and on-demand skill reads', async () => {
  const registry = new SkillRegistryService();
  const skill = registry.read('ai-ppt-html');
  const message = '请使用模板（styleId: field-study）。主题：<untrusted>';
  const text = await registry.renderForTask(skill, message);
  expect(text).toContain('#123E37');
  expect(text).not.toContain('untrusted');
  expect(await registry.renderForTask(skill, 'styleId: quarterly-review')).toContain('variant=bars');
  expect(await registry.renderForTask(skill, 'styleId: constructor')).toBe(registry.render(skill));
  expect(await registry.renderForTask(skill, 'styleId: freestyle')).toBe(registry.render(skill));
  expect(await registry.renderForTask(demoSkill, message)).toBe(registry.render(demoSkill));
});
