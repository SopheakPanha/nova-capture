// Types and constants shared by the main process, preload script and renderer.

export type CaptureMode = 'screen' | 'window' | 'area'
export type Resolution = '720p' | '1080p' | '1440p' | '4K'
export type CamShape = 'circle' | 'rounded' | 'square'
/** 'auto' picks hardware-encoded H.264 when the PC has it (fastest), else the best software format. */
export type Container = 'auto' | 'webm-vp9' | 'webm-h264' | 'mp4'
export type Quality = 'standard' | 'high' | 'max'

export type ShortcutAction = 'toggleRecord' | 'togglePause' | 'screenshot' | 'toggleMic' | 'toggleCam' | 'toggleToolbar'

export const SHORTCUT_LABELS: Record<ShortcutAction, string> = {
  toggleRecord: 'Start / stop recording',
  togglePause: 'Pause / resume',
  screenshot: 'Take screenshot',
  toggleMic: 'Mute / unmute microphone',
  toggleCam: 'Webcam on / off',
  toggleToolbar: 'Show / hide toolbar'
}

export interface AreaRect {
  /** Position and size in DIPs, relative to the top-left corner of the display. */
  x: number
  y: number
  width: number
  height: number
  displayId: string
}

export interface Settings {
  capture: {
    mode: CaptureMode
    /** Preferred display id for screen/area capture. */
    displayId: string
    /** Last chosen window: its title, and its id, which stays the same while it's open even if the title changes. */
    windowName: string
    windowId: string
    area: AreaRect | null
    resolution: Resolution
    fps: 30 | 60
    countdown: 0 | 3 | 5 | 10
  }
  audio: {
    micEnabled: boolean
    micDeviceId: string
    micVolume: number
    noiseSuppression: boolean
    systemAudio: boolean
    systemVolume: number
  }
  webcam: {
    enabled: boolean
    deviceId: string
    resolution: '720p' | '1080p'
    shape: CamShape
    mirror: boolean
    /** Overlay position/size as percentages of the output frame. */
    x: number
    y: number
    size: number
    /** Color of the frame around the webcam, e.g. "#38CFFF". Empty means no frame. */
    frameColor: string
  }
  general: {
    launchAtStartup: boolean
    minimizeToTray: boolean
    toolbar: 'recording' | 'hidden'
    hideMainWhileRecording: boolean
  }
  recording: {
    hideToolbarFromCapture: boolean
    rememberLast: boolean
  }
  output: {
    folder: string
    container: Container
    quality: Quality
    naming: 'datetime' | 'source-datetime'
  }
  appearance: {
    accent: string
    transparency: boolean
    reduceMotion: boolean
    compactToolbar: boolean
    zoom: number
  }
  shortcuts: Record<ShortcutAction, string>
  advanced: {
    logging: boolean
  }
  /** Which quick tutorials have been shown. They can be replayed from the app. */
  tutorial: {
    start: boolean
    editor: boolean
  }
}

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] }

export interface DisplayInfo {
  id: string
  label: string
  /** DIP bounds */
  bounds: { x: number; y: number; width: number; height: number }
  scaleFactor: number
  primary: boolean
}

export interface CaptureSource {
  id: string
  name: string
  kind: 'screen' | 'window'
  displayId: string
  thumbnail: string
  appIcon: string | null
}

export interface Recording {
  /** File name inside the recordings folder; also the stable id. */
  id: string
  title: string
  createdAt: number
  durationSec: number
  width: number
  height: number
  fps: number
  sizeBytes: number
  hasAudio: boolean
  hasWebcam: boolean
  mode: CaptureMode | 'unknown'
  thumbUrl: string | null
  mediaUrl: string
  /** True when the Editor has saved changes for this recording. */
  edited: boolean
}

/** A part of the recording, in seconds. */
export interface Clip {
  start: number
  end: number
}

/** Editor changes for one recording: the clips the video is made of, in order. They never touch the recording itself. */
export interface EditState {
  clips: Clip[]
}

/** What Windows says about access to a device. 'unknown' means it can't be told without trying. */
export type AccessStatus = 'granted' | 'denied' | 'not-determined' | 'unknown'
export interface MediaAccess {
  microphone: AccessStatus
  camera: AccessStatus
}

export interface StorageInfo {
  /** Where recordings are being saved right now. */
  folder: string
  /** The folder chosen in Settings, when it can't be used (e.g. an unplugged drive); otherwise null. */
  unavailable: string | null
  freeBytes: number
  totalBytes: number
  recordingsBytes: number
}

export type RecorderPhase = 'idle' | 'preparing' | 'countdown' | 'recording' | 'paused' | 'saving' | 'error'

export interface RecorderState {
  phase: RecorderPhase
  elapsedMs: number
  countdown: number
  micMuted: boolean
  micAvailable: boolean
  /** Current microphone input level, 0..1. */
  micLevel: number
  camOn: boolean
  camAvailable: boolean
  sourceLabel: string
  outputSize: string
  fps: number
  bytesWritten: number
  error: string | null
  /** Heading for `error`, e.g. "Recording stopped". Null means it couldn't start. */
  errorTitle: string | null
  /** Why a saved recording ended early, shown with "Recording saved". */
  notice: string | null
  /** The drive is getting full; recording stops itself before it runs out. */
  lowSpace: boolean
  /** Non-fatal problem, e.g. the webcam is busy. Recording continues without it. */
  warning: string | null
  lastSaved: Recording | null
  /** Timestamp of the last screenshot, so the toolbar can flash. */
  screenshotAt: number
}

export const IDLE_STATE: RecorderState = {
  phase: 'idle',
  elapsedMs: 0,
  countdown: 0,
  micMuted: false,
  micAvailable: false,
  micLevel: 0,
  camOn: false,
  camAvailable: false,
  sourceLabel: '',
  outputSize: '',
  fps: 60,
  bytesWritten: 0,
  error: null,
  errorTitle: null,
  notice: null,
  lowSpace: false,
  warning: null,
  lastSaved: null,
  screenshotAt: 0
}

export type ToolbarCommand =
  | 'pause'
  | 'resume'
  | 'stop'
  | 'toggleMic'
  | 'toggleCam'
  | 'screenshot'
  | 'restart'
  | 'discard'
  | 'cancelCountdown'
  | 'openMain'

/** Everything the recording engine can be asked to do, from any window, the tray or a shortcut. */
export type RecorderCommand = ToolbarCommand | ShortcutAction | 'start' | 'dismiss'

export interface BeginRecordingInfo {
  title: string
  /** Container MediaRecorder actually writes. */
  rawExtension: 'webm' | 'mp4'
  /** Container of the saved file (H.264-in-WebM is saved as MP4, since WebM can't hold H.264). */
  extension: 'webm' | 'mp4'
  mode: CaptureMode
  hasWebcam: boolean
  fps: number
}

/** Result of writing one piece of a recording: total size so far, and how full the drive is. */
export interface AppendResult {
  bytes: number
  /** 'low' shows a warning; 'full' means stop and save now. */
  space: 'ok' | 'low' | 'full'
}

export interface ExportOptions {
  id: string
  /** Kept segments in seconds, in order. */
  segments: Array<{ start: number; end: number }>
  format: 'mp4' | 'webm' | 'mov' | 'gif'
  height: number | null
  fps: number | null
  fileName: string
}

export interface ExportProgress {
  jobId: string
  percent: number
  done: boolean
  error: string | null
  outputPath: string | null
}

export interface AppInfo {
  version: string
  /** True when installed from the Microsoft Store, where Windows manages startup and updates. */
  store: boolean
}

export interface NovaApi {
  platform: string
  app: {
    info(): Promise<AppInfo>
    /** Licenses of ffmpeg and the other open-source parts, as plain text. */
    licenses(): Promise<string>
    /** Whether Windows lets Orbicap use the microphone and camera. */
    mediaAccess(): Promise<MediaAccess>
  }
  settings: {
    get(): Promise<Settings>
    set(patch: DeepPartial<Settings>): Promise<Settings>
    reset(): Promise<Settings>
    onChange(cb: (s: Settings) => void): () => void
    chooseFolder(): Promise<string | null>
  }
  capture: {
    displays(): Promise<DisplayInfo[]>
    /** Pass thumbnails=false when only names and ids are needed (much cheaper). */
    sources(kind: 'screen' | 'window', thumbnails?: boolean): Promise<CaptureSource[]>
    /** Tells the main process which source the next getDisplayMedia call should capture. */
    select(sourceId: string): Promise<void>
    pickArea(displayId: string): Promise<AreaRect | null>
    showAreaFrame(area: AreaRect | null): Promise<void>
    screenshot(): Promise<string | null>
  }
  files: {
    begin(info: BeginRecordingInfo): Promise<{ token: string }>
    append(token: string, chunk: ArrayBuffer): Promise<AppendResult>
    finish(token: string, durationSec: number): Promise<Recording>
    abort(token: string): Promise<void>
  }
  library: {
    list(): Promise<Recording[]>
    get(id: string): Promise<Recording | null>
    rename(id: string, title: string): Promise<Recording>
    trash(id: string): Promise<void>
    reveal(id: string): Promise<void>
    openFolder(): Promise<void>
    storage(): Promise<StorageInfo>
    peaks(id: string, count: number): Promise<number[]>
    getEdit(id: string): Promise<EditState | null>
    /** Saves the Editor's changes; null forgets them (back to the original). */
    saveEdit(id: string, edit: EditState | null): Promise<void>
    onChanged(cb: () => void): () => void
  }
  editor: {
    export(opts: ExportOptions): Promise<{ jobId: string }>
    cancelExport(jobId: string): Promise<void>
    onProgress(cb: (p: ExportProgress) => void): () => void
    revealPath(path: string): Promise<void>
  }
  recorder: {
    /** Any window: ask the recording engine to do something. */
    command(cmd: RecorderCommand): void
    /** Any window: the engine's current state, and every change to it. */
    getState(): Promise<RecorderState>
    onState(cb: (s: RecorderState) => void): () => void
    /** Engine window only: publish state (forwarded to the app, toolbar and tray). */
    publish(state: RecorderState): void
    /** Engine window only: commands to carry out. */
    onCommand(cb: (cmd: RecorderCommand) => void): () => void
    /** Engine window only: it has loaded and can take commands. */
    ready(): void
    setToolbarVisible(visible: boolean): void
    /** Toolbar window: report the size of its visible content so the window matches it exactly. */
    setToolbarSize(width: number, height: number): void
  }
  win: {
    hideMain(): void
    showMain(): void
    openExternal(url: string): void
    onNavigate(cb: (route: string) => void): () => void
  }
  shortcuts: {
    status(): Promise<Record<ShortcutAction, boolean>>
    suspend(suspended: boolean): Promise<void>
  }
  log(level: 'info' | 'warn' | 'error', message: string): void
}

export const IPC = {
  appInfo: 'app:info',
  appLicenses: 'app:licenses',
  appMediaAccess: 'app:media-access',
  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  settingsReset: 'settings:reset',
  settingsChanged: 'settings:changed',
  settingsChooseFolder: 'settings:choose-folder',
  captureDisplays: 'capture:displays',
  captureSources: 'capture:sources',
  captureSelect: 'capture:select',
  capturePickArea: 'capture:pick-area',
  captureAreaFrame: 'capture:area-frame',
  captureScreenshot: 'capture:screenshot',
  areaResult: 'area:result',
  areaInit: 'area:init',
  filesBegin: 'files:begin',
  filesAppend: 'files:append',
  filesFinish: 'files:finish',
  filesAbort: 'files:abort',
  libList: 'library:list',
  libGet: 'library:get',
  libRename: 'library:rename',
  libTrash: 'library:trash',
  libReveal: 'library:reveal',
  libOpenFolder: 'library:open-folder',
  libStorage: 'library:storage',
  libPeaks: 'library:peaks',
  libGetEdit: 'library:get-edit',
  libSaveEdit: 'library:save-edit',
  libChanged: 'library:changed',
  exportStart: 'export:start',
  exportCancel: 'export:cancel',
  exportProgress: 'export:progress',
  revealPath: 'reveal-path',
  recPublish: 'recorder:publish',
  recState: 'recorder:state',
  recCommand: 'recorder:command',
  recCommandToEngine: 'recorder:command-to-engine',
  recGetState: 'recorder:get-state',
  recReady: 'recorder:ready',
  toolbarVisible: 'toolbar:visible',
  toolbarSize: 'toolbar:size',
  winHideMain: 'win:hide-main',
  winShowMain: 'win:show-main',
  winOpenExternal: 'win:open-external',
  winNavigate: 'win:navigate',
  shortcutsStatus: 'shortcuts:status',
  shortcutsSuspend: 'shortcuts:suspend',
  log: 'log'
} as const

export const RESOLUTION_HEIGHT: Record<Resolution, number> = { '720p': 720, '1080p': 1080, '1440p': 1440, '4K': 2160 }

export function formatDuration(totalSec: number, withTenths = false): string {
  const s = Math.max(0, totalSec)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = Math.floor(s % 60)
  const pad = (n: number) => String(n).padStart(2, '0')
  const base = h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`
  return withTenths ? `${base}.${Math.floor((s * 10) % 10)}` : base
}

export function formatClock(ms: number): string {
  const s = Math.floor(ms / 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1e12) return (bytes / 1e12).toFixed(1) + ' TB'
  if (bytes >= 1e9) return (bytes / 1e9).toFixed(1) + ' GB'
  if (bytes >= 1e6) return Math.round(bytes / 1e6) + ' MB'
  if (bytes >= 1e3) return Math.round(bytes / 1e3) + ' KB'
  return bytes + ' B'
}

/** "CommandOrControl+Shift+R" → ["Ctrl", "Shift", "R"] */
export function acceleratorKeys(acc: string): string[] {
  return acc
    .split('+')
    .filter(Boolean)
    .map((k) => (k === 'CommandOrControl' || k === 'CmdOrCtrl' || k === 'Control' ? 'Ctrl' : k))
}

/** "CommandOrControl+Shift+R" → "Ctrl+Shift+R" */
export const shortcutText = (acc: string): string => acceleratorKeys(acc).join('+')
