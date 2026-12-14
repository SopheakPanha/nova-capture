// The app's and toolbar's view of the recorder. The engine runs in its own hidden window;
// this mirrors its state (through the main process) and sends it commands.
import { IDLE_STATE, type RecorderCommand, type RecorderState } from '@shared/types'

type Listener = (s: RecorderState) => void

let state: RecorderState = { ...IDLE_STATE }
const listeners = new Set<Listener>()
const beforeStart = new Set<() => void>()
let connected = false

function connect(): void {
  if (connected) return
  connected = true
  const apply = (s: RecorderState): void => {
    state = s
    for (const l of listeners) l(s)
  }
  window.nova.recorder.onState(apply)
  void window.nova.recorder.getState().then(apply)
}

export const recorder = {
  get state(): RecorderState {
    return state
  },
  subscribe(fn: Listener): () => void {
    connect()
    listeners.add(fn)
    fn(state)
    return () => listeners.delete(fn)
  },
  /**
   * Runs `fn` just before this window asks for a recording, so the Studio can let go of
   * the webcam and microphone previews before the recorder opens them.
   */
  onBeforeStart(fn: () => void): () => void {
    beforeStart.add(fn)
    return () => beforeStart.delete(fn)
  },
  command(cmd: RecorderCommand): void {
    window.nova.recorder.command(cmd)
  },
  start(): void {
    for (const fn of beforeStart) fn()
    window.nova.recorder.command('start')
  },
  stop: (): void => window.nova.recorder.command('stop'),
  pause: (): void => window.nova.recorder.command('pause'),
  resume: (): void => window.nova.recorder.command('resume'),
  toggleMic: (): void => window.nova.recorder.command('toggleMic'),
  cancelCountdown: (): void => window.nova.recorder.command('cancelCountdown'),
  dismiss: (): void => window.nova.recorder.command('dismiss')
}
