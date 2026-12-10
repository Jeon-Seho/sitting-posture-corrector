import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setServerAuth } from '../platform/serverAuth'
import { fetchWorkspace, saveAlertVolume, saveWorkspaceRules, serverSoundVolume, type ServerWorkspace } from './serverWorkspace'

const WORKSPACE = {
  schema_version: '2.0',
  profile: { name: '합성 사용자', age: 30, occupation: null },
  rules: { holdSeconds: 3, recoverSeconds: 3, realertSeconds: 60, threshold: 0.7 },
  preferences: { alerts_on: true },
  consents: { optional_profile: true },
  records: [],
}
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })

describe('server workspace (W1·W2)', () => {
  beforeEach(() => setServerAuth({ userId: '7', accessToken: async () => 'synthetic-token' }))
  afterEach(() => setServerAuth(null))

  it('reads the account rules from W1', async () => {
    const fetch = vi.fn(async () => json(WORKSPACE))
    const saved = await fetchWorkspace({ fetch })
    expect(saved.rules).toEqual(WORKSPACE.rules)
    expect(fetch).toHaveBeenCalledWith('/api/workspace', expect.objectContaining({ method: 'GET' }))
  })

  it('saves new rules with the latest profile and preferences unchanged', async () => {
    const rules = { holdSeconds: 5, recoverSeconds: 3, realertSeconds: 120, threshold: 0.6 }
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) =>
      json(init?.method === 'PUT' ? { ...WORKSPACE, rules } : WORKSPACE))
    const saved = await saveWorkspaceRules(rules, { fetch })
    expect(saved.rules).toEqual(rules)
    const put = fetch.mock.calls.find(([, init]) => init?.method === 'PUT')!
    expect(JSON.parse(String(put[1]!.body))).toEqual({
      profile: WORKSPACE.profile,
      rules,
      preferences: WORKSPACE.preferences,
    })
  })

  it('saves the alert volume as a whole W2 body with only the volume changed (요구 16)', async () => {
    const stored = { ...WORKSPACE, preferences: { alerts_on: true, alert_sound_volume: 60 } }
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) =>
      json(init?.method === 'PUT' ? { ...stored, preferences: { alerts_on: true, alert_sound_volume: 35 } } : stored))
    const saved = await saveAlertVolume(35, { fetch })
    expect(saved && serverSoundVolume(saved)).toBe(35)
    const put = fetch.mock.calls.find(([, init]) => init?.method === 'PUT')!
    expect(String(put[1]!.body)).toContain('"alert_sound_volume":35')
    expect(JSON.parse(String(put[1]!.body))).toEqual({
      profile: WORKSPACE.profile,
      rules: WORKSPACE.rules,
      preferences: { alerts_on: true, alert_sound_volume: 35 },
    })
  })

  it('sends nothing to a server that does not keep the volume yet', async () => {
    const fetch = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => json(WORKSPACE))
    expect(await saveAlertVolume(35, { fetch })).toBeNull()
    expect(fetch.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false)
  })

  it('reads the volume only when it is a whole number 0–100', () => {
    const read = (alert_sound_volume: unknown) =>
      serverSoundVolume({ ...WORKSPACE, preferences: { alerts_on: true, alert_sound_volume } } as unknown as ServerWorkspace)
    expect([read(0), read(100), read(60), read(undefined), read(60.5), read(101), read('60')]).toEqual([0, 100, 60, null, null, null, null])
  })

  it('refuses an answer without valid rules', async () => {
    const fetch = vi.fn(async () => json({ ...WORKSPACE, rules: { holdSeconds: 0 } }))
    await expect(fetchWorkspace({ fetch })).rejects.toThrow('서버 설정 응답을 확인하지 못했어요.')
  })
})
