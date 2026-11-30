import { useEffect, useState } from 'react'
import { CheckCircle, WarningCircle, X } from '../../components/icons'
import { alertPopupText } from './alertPopup'
import { desktopBridge } from './bridge'
import { DeveloperRow } from '../developer/DeveloperRow'

type Preview = 'ok' | 'warn' | 'toast' | null
type Choice = 'ok' | 'warn' | 'toast' | 'popup'
const CHOICES: [Choice, string][] = [['ok', '스낵바 · 확인'], ['warn', '스낵바 · 문제'], ['toast', '자세 알림'], ['popup', '앱 밖 알림창']]

const SHOW_MS = 5000

/**
 * 개발자 옵션 (2026-10-14): show the snackbar, the in-app posture toast and the desktop
 * popup on demand, with the same classes and the same popup window as the real ones, so
 * their look can be checked without waiting for a real alert.
 */
export function AlertPreview() {
  const [shown, setShown] = useState<Preview>(null)
  const [note, setNote] = useState('')
  const [choice, setChoice] = useState<Choice>('toast')
  useEffect(() => {
    if (!shown) return
    const timer = setTimeout(() => setShown(null), SHOW_MS)
    return () => clearTimeout(timer)
  }, [shown])

  async function popup() {
    const send = desktopBridge()?.showAlert
    if (!send) {
      setNote('앱 밖 알림창은 데스크톱 앱에서만 떠요.')
      setShown('warn')
      return
    }
    const delivery = await send({ ...alertPopupText(false), preview: true }).catch((caughtError) => {
      console.error('[features/desktop/AlertPreview.tsx:popup] Operation failed', caughtError)
      return null
    })
    setNote(delivery === 'popup' ? '화면 오른쪽 아래에 앱 밖 알림창을 열었어요.' : '앱 밖 알림창을 열지 못했어요. 창 상태와 알림 설정을 확인해 주세요.')
    setShown(delivery === 'popup' ? 'ok' : 'warn')
  }

  function show() {
    if (choice === 'ok') { setNote('저장했어요. 다음 측정부터 적용돼요.'); setShown('ok') }
    else if (choice === 'warn') { setNote('설정을 저장하지 못했어요.'); setShown('warn') }
    else if (choice === 'toast') setShown('toast')
    else void popup()
  }

  return (
    <DeveloperRow name="알림 표시" description="스낵바, 측정 중 자세 알림, 앱 밖 자세 알림창을 실제와 같은 모양으로 띄워 봐요.">
      <select className="dev-row-select" aria-label="알림 종류" value={choice} onChange={(event) => setChoice(event.target.value as Choice)}>
        {CHOICES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <button className="btn btn-sm" onClick={show}>띄우기</button>
      {(shown === 'ok' || shown === 'warn') && (
        <p role="status" className={`service-notice ${shown === 'warn' ? 'is-warn' : 'is-ok'}`}>
          {shown === 'warn' ? (
            <WarningCircle size={20} weight="fill" className="icon" />
          ) : (
            <CheckCircle size={20} weight="fill" className="icon" />
          )}
          <span>{note}</span>
          <button className="snack-close" aria-label="알림 닫기" onClick={() => setShown(null)}>
            <X size={16} weight="bold" />
          </button>
        </p>
      )}
      {shown === 'toast' && (
        <div className="toast" role="status">
          <WarningCircle size={22} weight="fill" className="icon" />
          <div>
            <div className="alert-title">자세를 확인해 주세요</div>
            <div className="alert-desc">{alertPopupText(false).body}</div>
          </div>
        </div>
      )}
    </DeveloperRow>
  )
}
