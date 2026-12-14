// Entry point of the hidden recorder window (route #/recorder). It loads no React and no
// styles: just the engine, so the process that records stays as small as possible.
import { engine } from './engine'

export async function startRecorderHost(): Promise<void> {
  window.nova.recorder.onCommand((cmd) => engine.handleCommand(cmd))
  window.nova.settings.onChange((s) => engine.setSettings(s))
  engine.setSettings(await window.nova.settings.get())
  window.nova.recorder.ready()
}
