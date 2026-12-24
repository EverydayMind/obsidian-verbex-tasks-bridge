import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import generated from '../src/provider/agent-assets.generated.json'
import pluginManifest from '../manifest.json'
import config from '../agent-skills/config.json'
import { agentSkillNames, describeAgentAssets, readAgentAsset } from '../src/provider/agentSkills'
import { createBridgeRuntime } from '../src/provider/provider'
import { ports } from './fakeTasks'

const sha = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
const root = path.resolve(__dirname, '../agent-skills')

function sources(): Record<string, Buffer> {
  const result: Record<string, Buffer> = {}
  for (const id of readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory())) {
    for (const loc of readdirSync(path.join(root, id.name), { withFileTypes: true }).filter((e) => e.isDirectory())) {
      result[`${id.name}/${loc.name}`] = readFileSync(path.join(root, id.name, loc.name, 'SKILL.md'))
    }
  }
  return result
}

describe('generated agent assets', () => {
  it('are fresh against agent-skills sources (the Verbex generator `check` is the authority)', () => {
    const files = sources()
    expect(config).toEqual({ pluginId: 'verbex-tasks-bridge', out: 'src/provider/agent-assets.generated.json' })
    expect(generated.generator).toBe('verbex-plugin-skills@1')
    expect(generated.pluginId).toBe(pluginManifest.id)
    expect(Object.keys(files).sort()).toEqual(['obsidian-tasks/en', 'obsidian-tasks/ko'])
    expect(Object.keys(generated.sources).sort()).toEqual(Object.keys(files).sort())
    for (const [key, data] of Object.entries(files)) {
      expect(data.includes(13), key).toBe(false)
      expect((generated.sources as Record<string, string>)[key], key).toBe(sha(data))
      const match = /^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n?/.exec(data.toString('utf8'))
      expect(match, key).not.toBeNull()
      const body = data.toString('utf8').slice(match![0].length)
      expect((generated.bodies as Record<string, string>)[key], key).toBe(body)
      const [id, locale] = key.split('/')
      const entry = generated.assets.skills.find((s) => s.id === id && s.locale === locale)
      expect(entry?.bodySha256, key).toBe(sha(body))
      expect(entry!.bodyTokens, key).toBeLessThanOrEqual(4000)
    }
  })
  it('point at this plugin and drop the retired Verbex-internal syntax', () => {
    for (const skill of generated.assets.skills) {
      const fm = skill.frontmatter as Record<string, unknown>
      expect(fm['preferred-tools']).toEqual(['plg__verbex-tasks-bridge__toggle_done', 'plg__verbex-tasks-bridge__check_note_queries'])
      expect(fm['required-plugins']).toEqual(['verbex-tasks-bridge', 'obsidian-tasks-plugin'])
      expect(fm.tools).toBeUndefined()
      if (skill.locale === 'en') expect(JSON.stringify(fm)).not.toMatch(/[ㄱ-힣]/)
    }
    for (const body of Object.values(generated.bodies)) {
      expect(body).not.toMatch(/replace_in_file|connector|커넥터|\{\{/)
      expect(body).toContain('plg__verbex-tasks-bridge__toggle_done')
      expect(body).toContain('plg__verbex-dataview-bridge__query')
    }
  })
  it('describeAssets returns independent copies and readAsset accepts only exact requests', () => {
    const first = describeAgentAssets()
    expect(first).toEqual(generated.assets)
    first.skills.length = 0
    expect(describeAgentAssets().skills).toHaveLength(2)
    expect(readAgentAsset({ kind: 'skill', id: 'obsidian-tasks', locale: 'en' })).toEqual({ body: (generated.bodies as Record<string, string>)['obsidian-tasks/en'] })
    for (const bad of [
      { kind: 'skill', id: 'nope', locale: 'ko' },
      { kind: 'skill', id: 'obsidian-tasks', locale: 'fr' },
      { kind: 'tool', id: 'obsidian-tasks', locale: 'en' },
      { kind: 'skill', id: 'obsidian-tasks', locale: 'en', extra: 1 },
      { kind: 'skill', id: '__proto__', locale: 'en' },
      null,
      'x',
      [],
    ])
      expect(() => readAgentAsset(bad), JSON.stringify(bad)).toThrow()
    expect(agentSkillNames('en')).toEqual(['Obsidian Tasks Guide'])
  })
  it('the provider exposes them only through the advertised host members', () => {
    const runtime = createBridgeRuntime(ports({ host: true }), '0.1.0')
    const p = runtime.provider as { describeAssets(): unknown; readAsset(request: unknown): unknown }
    expect(p.describeAssets()).toEqual(generated.assets)
    expect(p.readAsset({ kind: 'skill', id: 'obsidian-tasks', locale: 'ko' })).toEqual({ body: (generated.bodies as Record<string, string>)['obsidian-tasks/ko'] })
    const absent = createBridgeRuntime(ports({ host: false }), '0.1.0')
    expect('describeAssets' in absent.provider).toBe(false)
  })
})
