import { randomBytes } from 'node:crypto'

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

export function ulid(): string {
  let time = Date.now()
  let prefix = ''
  for (let i = 0; i < 10; i += 1) {
    prefix = CROCKFORD[time % 32] + prefix
    time = Math.floor(time / 32)
  }
  const bytes = randomBytes(10)
  let rand = ''
  for (const byte of bytes) rand += CROCKFORD[byte % 32]
  return prefix + rand
}

export function prefixedId(prefix: string): string {
  return `${prefix}_${ulid()}`
}
