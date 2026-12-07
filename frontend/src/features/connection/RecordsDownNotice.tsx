import { useEffect, useState } from 'react'
import { WarningCircle, X } from '../../components/icons'
import type { PageError } from './pageError'

export const RECORDS_DOWN = '서버와 연결되지 않아 기록을 불러오지 못하고 있어요. 연결되면 이 안내는 저절로 사라져요.'
export const RECORDS_REFUSED = '서버가 기록 요청을 받지 않고 있어요. 앱을 새로 고친 뒤 다시 확인해 주세요.'

/**
 * The background record check (R1 every 15 s while not measuring) keeps failing (12/07): one card
 * that stays while it fails and goes by itself on the next success. The 「오늘」·「기록」 screens
 * have their own error page, and no internet has its own page everywhere, so the caller shows this
 * only elsewhere. Closed with X, it stays closed until this run of failures is over.
 */
export function RecordsDownNotice({ failure, shown }: { failure: PageError | undefined; shown: boolean }) {
  const [closed, setClosed] = useState(false)
  const failing = !!failure
  useEffect(() => {
    if (!failing) setClosed(false)
  }, [failing])
  if (!failure || !shown || closed) return null
  return (
    <p role="status" className="service-notice is-warn">
      <WarningCircle size={20} weight="fill" className="icon" />
      <span>{failure.kind === 'request' ? RECORDS_REFUSED : RECORDS_DOWN}</span>
      <button className="snack-close" aria-label="알림 닫기" onClick={() => setClosed(true)}>
        <X size={16} weight="bold" />
      </button>
    </p>
  )
}
