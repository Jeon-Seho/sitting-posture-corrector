// After `desktop:installer`: refresh the Desktop shortcut 「PoseGood 설치 파일」 to the installer just built
// (release/PoseGood-Setup-<version>.exe), so the newest one is always one click away (user request 2026-12-03).
// Its own name keeps it apart from the installed app's 「PoseGood」 shortcut.
import { access, readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

if (process.platform !== 'win32') throw new Error('Windows packaging requires Windows')
const frontend = fileURLToPath(new URL('..', import.meta.url))
const { version } = JSON.parse(await readFile(join(frontend, 'package.json'), 'utf8'))
const installer = join(frontend, 'release', `PoseGood-Setup-${version}.exe`)
await access(installer)
execFileSync('powershell.exe', [
  '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
  '-File', join(frontend, 'scripts', 'create-desktop-shortcut.ps1'),
  '-TargetExe', installer,
  '-IconPath', join(frontend, 'public', 'branding', 'posegood-icon.ico'),
  '-Name', 'PoseGood 설치 파일',
], { stdio: 'inherit', windowsHide: true })
