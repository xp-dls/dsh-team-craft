import { readFile, realpath, stat } from 'node:fs/promises'
import { extname, isAbsolute, join, relative, resolve, sep, win32 } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = resolve(import.meta.dirname, '..')
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))

const SKIP_NODE_IMPORT = new Set(['./client', './bridge-cli', './package.json', './icon', './host/icon'])
const ALLOWED_ICON_EXTS = new Set(['.svg', '.png', '.jpg', '.jpeg', '.webp'])
const MAX_ICON_BYTES = 256 * 1024

let failures = 0
for (const [subpath, target] of Object.entries(pkg.exports ?? {})) {
  const rel = typeof target === 'string' ? target : target?.default
  if (!rel) continue
  const abs = join(root, rel)
  try {
    await stat(abs)
    console.log(`OK export ${subpath} -> ${rel}`)
  } catch {
    console.error(`MISSING export ${subpath} -> ${rel}`)
    failures++
    continue
  }

  if (!SKIP_NODE_IMPORT.has(subpath) && rel.endsWith('.js')) {
    try {
      const mod = await import(pathToFileURL(abs).href)
      console.log(`OK import ${subpath} (${Object.keys(mod).length} exports)`)
      if (subpath === './typert') {
        const typert = mod.TYPERT
        if (!typert || typert.package !== pkg.name || typert.face !== 'host') {
          throw new Error('TYPERT manifest must declare matching package name and face === "host"')
        }
        if (!Array.isArray(typert.schemas) || !Array.isArray(typert.invocations)) {
          throw new Error('TYPERT manifest must declare array schemas and invocations')
        }
        for (const svc of typert.model?.services ?? []) {
          if (!Array.isArray(svc.tags) || !Array.isArray(svc.members) || !Array.isArray(svc.types)) {
            throw new Error(`TYPERT service "${svc.key}" must declare array tags, members, and types`)
          }
        }
        for (const inv of typert.invocations) {
          if (!inv.id || !inv.service || !inv.namespace || !inv.method) {
            throw new Error(`TYPERT invocation missing required identity fields: ${JSON.stringify(inv)}`)
          }
          if (!Array.isArray(inv.parameters) || !inv.result || typeof inv.result.create !== 'function') {
            throw new Error(`TYPERT invocation "${inv.id}" has invalid parameters/result codec`)
          }
        }
        console.log(`OK typert manifest (${typert.invocations.length} invocations)`)
      }
    } catch (error) {
      console.error(`FAILED import ${subpath}: ${error instanceof Error ? error.message : String(error)}`)
      failures++
    }
  }
}

try {
  await stat(join(root, pkg.dsh.bundle.patch))
  console.log(`OK bundle patch -> ${pkg.dsh.bundle.patch}`)
} catch {
  console.error(`MISSING bundle patch -> ${pkg.dsh.bundle.patch}`)
  failures++
}

if (pkg.icon !== undefined) {
  try {
    if (typeof pkg.icon !== 'string' || pkg.icon.trim() === '') {
      throw new Error('package.json icon must be a non-empty relative path')
    }
    if (isAbsolute(pkg.icon) || win32.isAbsolute(pkg.icon) || /^[A-Za-z][A-Za-z\d+.-]*:/u.test(pkg.icon)) {
      throw new Error(`package.json icon must be a relative file path: ${pkg.icon}`)
    }
    const ext = extname(pkg.icon).toLowerCase()
    if (!ALLOWED_ICON_EXTS.has(ext)) {
      throw new Error(`package.json icon must be SVG, PNG, JPEG, or WebP: ${pkg.icon}`)
    }
    const rootReal = await realpath(root)
    const iconReal = await realpath(resolve(rootReal, pkg.icon))
    const rel = relative(rootReal, iconReal)
    if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
      throw new Error(`package.json icon must remain inside package root: ${pkg.icon}`)
    }
    const iconStat = await stat(iconReal)
    if (!iconStat.isFile()) {
      throw new Error(`package.json icon must be a regular file: ${pkg.icon}`)
    }
    if (iconStat.size > MAX_ICON_BYTES) {
      throw new Error(`package.json icon exceeds 256 KiB (${iconStat.size} bytes): ${pkg.icon}`)
    }
    const normalizedRel = rel.split(sep).join('/')
    const filesList = Array.isArray(pkg.files) ? pkg.files : []
    const coveredByFiles =
      filesList.length === 0 ||
      filesList.some(entry => {
        const norm = String(entry).replace(/^\.\//, '').replace(/\/+$/, '')
        if (norm === normalizedRel) return true
        if (norm.endsWith('/**/*') || norm.endsWith('/**')) {
          const prefix = norm.replace(/\/\*\*(\/\*)?$/, '/')
          return normalizedRel.startsWith(prefix)
        }
        return normalizedRel.startsWith(`${norm}/`)
      })
    if (!coveredByFiles) {
      throw new Error(`package.json icon "${normalizedRel}" is not included in package.json "files"`)
    }
    console.log(`OK plugin icon -> ${pkg.icon} (${iconStat.size} bytes)`)
  } catch (error) {
    console.error(`INVALID plugin icon: ${error instanceof Error ? error.message : String(error)}`)
    failures++
  }
}

if (failures > 0) {
  process.exit(1)
}
console.log('Artifact & ESM import check passed.')
