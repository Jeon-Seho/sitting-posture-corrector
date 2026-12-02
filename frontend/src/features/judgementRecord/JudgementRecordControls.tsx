import { useSyncExternalStore } from 'react'
import { downloadRecord, recordCount, recordingOn, setRecordingOn, subscribeRecord } from './recorder'

/**
 * 「판정 기록」 buttons (TEST ONLY — remove before the official release). Shown on the preparation
 * page (so the registration is recorded too) and on the measurement page and its result.
 */
export function JudgementRecordControls({ download = true }: Readonly<{ download?: boolean }>) {
  const on = useSyncExternalStore(subscribeRecord, recordingOn, () => false)
  const count = useSyncExternalStore(subscribeRecord, recordCount, () => 0)
  return (
    <>
      <button
        className="chip"
        aria-pressed={on}
        title="테스트용: 카메라 설정·기준 등록·보낸 좌표·서버 판정을 이 기기에만 모아 파일로 내려받아요. 영상은 남기지 않아요."
        onClick={() => setRecordingOn(!on)}
      >
        판정 기록 {on ? '켜짐' : '꺼짐'} · 테스트
      </button>
      {download && count > 0 && (
        <button className="chip" title="마지막 측정 한 번의 기록이에요. 다음 측정을 시작하면 새로 모아요." onClick={downloadRecord}>
          기록 내려받기 ({count.toLocaleString()}줄)
        </button>
      )}
    </>
  )
}
