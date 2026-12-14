import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import { getSettings } from './settings'

let stream: fs.WriteStream | null = null

export function logDir(): string {
  return path.join(app.getPath('userData'), 'logs')
}

function out(): fs.WriteStream | null {
  if (!getSettings().advanced.logging) return null
  if (!stream) {
    fs.mkdirSync(logDir(), { recursive: true })
    stream = fs.createWriteStream(path.join(logDir(), 'nova-capture.log'), { flags: 'a' })
  }
  return stream
}

export function log(level: 'info' | 'warn' | 'error', message: string): void {
  const line = `${new Date().toISOString()} [${level}] ${message}`
  if (level === 'error') console.error(line)
  else console.log(line)
  try {
    out()?.write(line + '\n')
  } catch {
    // Logging must never crash the app.
  }
}
