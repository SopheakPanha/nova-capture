// Checks the publisher details that Partner Center gives you (Product management › Product
// identity). They go in store/identity.json and aren't secret: they're public in every Store app.
import fs from 'node:fs'
import path from 'node:path'

/** Returns a list of problems, empty when everything is ready for a Store build. */
export function identityProblems(identity, version) {
  const problems = []
  const text = (k) => (typeof identity?.[k] === 'string' ? identity[k].trim() : '')
  const name = text('identityName')
  const publisher = text('publisher')
  if (!name) problems.push('identityName is empty (Partner Center: "Package/Identity/Name")')
  else if (!/^[A-Za-z0-9.-]{3,50}$/.test(name)) problems.push(`identityName "${name}" is not valid: copy it exactly from Partner Center`)
  if (!publisher) problems.push('publisher is empty (Partner Center: "Package/Identity/Publisher")')
  else if (!/^CN=/.test(publisher)) problems.push('publisher must start with "CN=": copy it exactly from Partner Center')
  if (!text('publisherDisplayName')) problems.push('publisherDisplayName is empty (Partner Center: "Package/Properties/PublisherDisplayName")')
  if (!/^[1-9]\d*\.\d+\.\d+$/.test(version ?? '')) problems.push(`version ${version} can't be used: the Store needs 1.0.0 or higher, as three numbers`)
  return problems
}

export function readIdentity(root) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, 'store', 'identity.json'), 'utf8'))
  } catch (err) {
    throw new Error(`store/identity.json could not be read: ${err.message}`)
  }
}
