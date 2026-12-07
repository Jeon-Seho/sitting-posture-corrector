import { describe, expect, it } from 'vitest'
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer'
import type { PageError } from './pageError'
import { RECORDS_DOWN, RECORDS_REFUSED, RecordsDownNotice } from './RecordsDownNotice'

const text = (node: ReactTestInstance | string): string => (typeof node === 'string' ? node : node.children.map(text).join(''))
const failure = (kind: PageError['kind']): PageError => ({ kind, status: kind === 'request' ? 400 : 503, at: 0, retry: () => {} })

describe('records-down card (12/07, synthetic only)', () => {
  it('stays while R1 fails, goes by itself on success, and stays closed for the rest of that run', () => {
    let renderer!: ReactTestRenderer
    act(() => { renderer = create(<RecordsDownNotice failure={failure('server')} shown />) })
    expect(text(renderer.root)).toContain(RECORDS_DOWN)

    act(() => renderer.root.findByProps({ 'aria-label': '알림 닫기' }).props.onClick())
    act(() => renderer.update(<RecordsDownNotice failure={{ ...failure('server'), at: 15000 }} shown />))
    expect(renderer.toJSON()).toBeNull()

    act(() => renderer.update(<RecordsDownNotice failure={undefined} shown />))
    expect(renderer.toJSON()).toBeNull()
    act(() => renderer.update(<RecordsDownNotice failure={failure('server')} shown />))
    expect(text(renderer.root)).toContain(RECORDS_DOWN)
  })

  it('is hidden where the caller says so, and words a refused request differently', () => {
    let renderer!: ReactTestRenderer
    act(() => { renderer = create(<RecordsDownNotice failure={failure('server')} shown={false} />) })
    expect(renderer.toJSON()).toBeNull()
    act(() => renderer.update(<RecordsDownNotice failure={failure('request')} shown />))
    expect(text(renderer.root)).toContain(RECORDS_REFUSED)
  })
})
