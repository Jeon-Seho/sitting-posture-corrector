import { useState } from 'react'
import { MAIL_CODE_ALPHABET, normalizeMailCode } from './mailApi'

const LENGTH = 6
const NOT_CODE = new RegExp(`[^${MAIL_CODE_ALPHABET}]`, 'g')

/** 서버와 같은 정리(대문자, 공백·`-` 제거) 뒤 코드에 없는 글자를 빼고 6자까지만 남긴다. */
export const cleanMailCode = (value: string) => normalizeMailCode(value).replace(NOT_CODE, '').slice(0, LENGTH)

/**
 * 메일의 6자리 코드를 한 칸에 한 글자씩, 메일처럼 `000-000` 모양으로 보여 준다(12/1 디자인). 실제 입력은 칸 위에 투명하게 겹친
 * 한 개의 입력이라 붙여넣기·`one-time-code` 자동 채우기·지우기가 보통 입력처럼 동작한다.
 */
export function MailCodeBoxes({ id, value, disabled, invalid, onChange }: {
  id: string; value: string; disabled?: boolean; invalid?: boolean; onChange: (value: string) => void
}) {
  const [focused, setFocused] = useState(false)
  const chars = cleanMailCode(value)
  const active = Math.min(chars.length, LENGTH - 1)
  return <div className={`code-boxes${disabled ? ' is-disabled' : ''}${invalid ? ' is-invalid' : ''}`}>
    <input id={id} className="code-boxes-input" name="mail-code" required
      maxLength={12} inputMode="text" autoCapitalize="characters" autoComplete="one-time-code" spellCheck={false}
      aria-invalid={invalid || undefined} value={chars} disabled={disabled}
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
      onChange={e => onChange(cleanMailCode(e.target.value))} />
    {Array.from({ length: LENGTH }, (_, i) => [
      // 메일에 보이는 모양(`K7M-4QX`)처럼 3칸 · `-` · 3칸으로 나눠 보인다. `-`는 입력 값에 들어가지 않는다.
      i === LENGTH / 2 && <span key="dash" aria-hidden="true" className="code-dash">-</span>,
      <span key={i} aria-hidden="true" className={`code-box${chars[i] ? ' is-filled' : ''}${focused && i === active ? ' is-active' : ''}`}>
        {chars[i] ?? ''}
      </span>,
    ])}
  </div>
}
