import fs from 'fs'
import path from 'path'

// Orbicap was called Nova Capture until December 2026. Windows keeps an app's settings in a
// folder named after it, so without this the renamed app would open with blank settings and,
// because the save folder is one of them, an empty Library.

export const FORMER_NAME = 'Nova Capture'

/**
 * On the first start under the new name, copies the old settings file over. The old save folder
 * comes with it, so recordings stay where they are and still show up. Nothing old is changed or
 * deleted. Returns whether settings were carried over.
 */
export function carryOverSettings(appData: string, userData: string): boolean {
  const from = path.join(appData, FORMER_NAME, 'settings.json')
  const to = path.join(userData, 'settings.json')
  try {
    if (!fs.existsSync(from)) return false
    fs.mkdirSync(userData, { recursive: true })
    // COPYFILE_EXCL: never replace settings the renamed app already has.
    fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL)
    return true
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') console.error('[settings] could not carry over the old settings', err)
    return false
  }
}
