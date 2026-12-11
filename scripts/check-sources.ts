import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const banned = [/collab\.name\.ng/, /nche\.dev/]
const skip = new Set(['node_modules', 'vendor', 'dist', 'public', '.git', 'storage'])

function walk(dir: string): string[] {
  const found: string[] = []
  for (const name of readdirSync(dir)) {
    if (skip.has(name)) continue
    const path = join(dir, name)
    const stat = statSync(path)
    if (stat.isDirectory()) found.push(...walk(path))
    else found.push(path)
  }
  return found
}

const hits: string[] = []
for (const file of walk(root)) {
  if (file.endsWith('.md') || file.endsWith('.example') || file.includes(`${join('docs', '')}`)) continue
  if (!/\.(ts|js|vue|php|json|yml|yaml)$/.test(file)) continue
  if (file.endsWith('package-lock.json')) continue
  const text = readFileSync(file, 'utf8')
  if (banned.some((pattern) => pattern.test(text))) hits.push(file)
}
if (hits.length) {
  console.error(hits.join('\n'))
  process.exit(1)
}
console.log('no hard-coded launch hosts in source')
