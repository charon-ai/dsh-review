// 插件清单的版本与入口契约：防止再次声明成只支持旧 DSH 版本。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

// 只需覆盖本清单的两种比较符：>= 与 <。预发布标识按 semver 规则比较。
function parseVersion(text) {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(text.trim())
  assert.ok(m, `bad semver: ${text}`)
  return { main: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] === undefined ? null : m[4].split('.') }
}

function compare(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a.main[i] !== b.main[i]) return a.main[i] < b.main[i] ? -1 : 1
  }
  if (a.pre === null && b.pre === null) return 0
  if (a.pre === null) return 1
  if (b.pre === null) return -1
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i]
    const y = b.pre[i]
    if (x === undefined) return -1
    if (y === undefined) return 1
    const xn = /^\d+$/.test(x)
    const yn = /^\d+$/.test(y)
    if (xn && yn) {
      if (Number(x) !== Number(y)) return Number(x) < Number(y) ? -1 : 1
    } else if (xn !== yn) {
      return xn ? -1 : 1
    } else if (x !== y) {
      return x < y ? -1 : 1
    }
  }
  return 0
}

function satisfies(version, range) {
  const v = parseVersion(version)
  return range.trim().split(/\s+/).every(part => {
    const m = /^(>=|<)(.+)$/.exec(part)
    assert.ok(m, `unsupported range token: ${part}`)
    const c = compare(v, parseVersion(m[2]))
    return m[1] === '>=' ? c >= 0 : c < 0
  })
}

test('manifest: engines.dsh covers 0.3.0-rc.4 and 0.4.0-rc.1, excludes 0.5 prereleases', () => {
  const range = pkg.engines && pkg.engines.dsh
  assert.equal(typeof range, 'string')
  assert.equal(satisfies('0.3.0-rc.4', range), true)
  assert.equal(satisfies('0.4.0-rc.1', range), true)
  assert.equal(satisfies('0.4.0', range), true)
  assert.equal(satisfies('0.5.0-rc.1', range), false)
  assert.equal(satisfies('0.5.0', range), false)
  assert.equal(satisfies('0.3.0-rc.3', range), false)
})

test('manifest: client and bundle entries exist and declare the expected shape', () => {
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.equal(pkg.dsh.client.immediately, true)
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-conversation'))
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.exports['.'], './index.js')
  assert.equal(pkg.exports['./client'], './client.js')
  assert.ok(existsSync(join(root, 'index.js')))
  assert.ok(existsSync(join(root, 'client.js')))
  assert.ok(existsSync(join(root, 'cordis.patch.yml')))
})

test('code is self-contained: no @deepseek-ai or node_modules imports in client/host entries', () => {
  for (const file of ['index.js', 'client.js']) {
    const source = readFileSync(join(root, file), 'utf8')
    assert.doesNotMatch(source, /from\s+['"]@deepseek-ai\//, file)
    assert.doesNotMatch(source, /require\(\s*['"]@deepseek-ai\//, file)
  }
})
