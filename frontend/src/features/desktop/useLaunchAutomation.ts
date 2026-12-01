import { useEffect, useRef } from 'react'
import type { CameraController } from '../../hooks/useCamera'
import { desktopBridge } from './bridge'

/**
 * When the desktop app was started from the OS startup list and the user opted in,
 * connect the camera once the signed-in measure screen is showing. It runs at most once
 * per app start, so turning the camera off afterwards is respected.
 *
 * Turning the camera on is all it does: 측정하기 then registers this measurement's posture and
 * starts measuring by itself (ADR 0055), the same as a click on 「카메라 켜기」 on the web.
 */
export function useLaunchAutomation({ camera, ready }: { camera: CameraController; ready: boolean }) {
  const settled = useRef(false)
  const latest = useRef({ camera, ready })
  latest.current = { camera, ready }
  useEffect(() => {
    if (settled.current || !ready || camera.state !== 'off') return
    const bridge = desktopBridge()
    if (!bridge) return
    bridge
      .getLaunchInfo()
      .then((info) => {
        if (settled.current) return
        if (!info?.launchedAtLogin || !info.autoCamera) {
          settled.current = true
          return
        }
        const now = latest.current
        if (!now.ready || now.camera.state !== 'off') return
        settled.current = true
        void now.camera.connect()
      })
      .catch((caughtError) => {
        console.error('[features/desktop/useLaunchAutomation.ts:useLaunchAutomation] Operation failed', caughtError)
        settled.current = true
      })
  }, [ready, camera.state])
}
