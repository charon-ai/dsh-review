// 在 Node 里对浏览器半部做冒烟测试：不依赖真实 React/DOM，只验证注册与关键分支。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const clientSource = readFileSync(join(here, '..', 'client.js'), 'utf8')

// 极简 React：createElement 返回普通对象；hooks 返回初值。
const fakeReact = {
  createElement(type, props, ...children) {
    return { type, props: props ?? {}, children }
  },
  useState(initial) { return [typeof initial === 'function' ? initial() : initial, () => {}] },
  useRef(initial) { return { current: initial } },
  useEffect() { return undefined },
}

function loadClient() {
  let loaded
  const window = { __ModuleLoader__: { load(entry) { loaded = entry } } }
  new Function('window', clientSource)(window)
  assert.equal(loaded.id, 'dsh-review')
  return loaded.factory(name => {
    if (name === 'react') return fakeReact
    throw new Error(`unexpected require: ${name}`)
  })
}

function makeCtx(executeImpl) {
  const registrations = []
  const locales = []
  const executed = []
  const ctx = {
    locale: {
      register(ns, dicts) { locales.push([ns, dicts]); return () => {} },
      bind(ns) { return key => `${ns}:${key}` },
    },
    remote: {
      commands: {
        async execute(sessionId, line, attachments) {
          executed.push([sessionId, line, attachments])
          return executeImpl(sessionId, line, attachments)
        },
      },
    },
    slots: {
      inject(_key, callback) { callback(); return () => {} },
      register(options, component) { registrations.push({ options, component }); return () => {} },
    },
    effect(fn) { return fn() },
  }
  return { ctx, registrations, locales, executed }
}

function findEl(node, predicate) {
  if (node === null || node === undefined) return undefined
  if (Array.isArray(node)) {
    for (const item of node) { const found = findEl(item, predicate); if (found !== undefined) return found }
    return undefined
  }
  if (typeof node !== 'object') return undefined
  if (predicate(node)) return node
  return findEl(node.children, predicate)
}

test('client registers the toggle slot and the command-view suppressor', () => {
  const plugin = loadClient()
  const h = makeCtx(() => ({ ok: true, value: { commandId: 'c1', result: { kind: 'success' } } }))
  plugin.apply(h.ctx)
  assert.equal(h.locales[0][0], 'dsh-review')
  assert.equal(h.locales[0][1].zh['chip.label'], '复习模式')

  const toggle = h.registrations.find(r => r.options.name === 'conversation.input.left')
  assert.ok(toggle)
  assert.equal(toggle.options.id, 'dsh-review')
  assert.equal(toggle.options.order, -100)

  const commandview = h.registrations.find(r => r.options.name === 'conversation.chat.commandview')
  assert.ok(commandview)
  assert.equal(commandview.options.key, 'review')
})

test('toggle setArmed issues /review on|off and reports failures', async () => {
  const plugin = loadClient()
  const ok = makeCtx(() => ({ ok: true, value: { commandId: 'c1', result: { kind: 'success' } } }))
  plugin.apply(ok.ctx)
  const toggle = ok.registrations.find(r => r.options.name === 'conversation.input.left')
  const injected = toggle.options.inject('s1')
  assert.equal(await injected.setArmed(true), null)
  assert.equal(await injected.setArmed(false), null)
  assert.deepEqual(ok.executed, [['s1', '/review on', []], ['s1', '/review off', []]])

  const rejecting = makeCtx(() => ({ ok: false, error: { code: 'denied', message: 'no access' } }))
  plugin.apply(rejecting.ctx)
  const t2 = rejecting.registrations.find(r => r.options.name === 'conversation.input.left')
  const r = await t2.options.inject('s1').setArmed(true)
  assert.match(r, /no access/)
  assert.match(r, /denied/)
})

test('successful review command rows render nothing; error rows render text', () => {
  const plugin = loadClient()
  const h = makeCtx(() => ({ ok: true, value: {} }))
  plugin.apply(h.ctx)
  const view = h.registrations.find(r => r.options.name === 'conversation.chat.commandview').component
  assert.equal(view({ node: { outcome: { kind: 'success', text: 'ok' } } }), null)
  assert.equal(view({ node: { outcome: null } }), null)
  const err = view({ node: { outcome: { kind: 'error', text: '用法：/review on 或 /review off' } } })
  assert.ok(err)
  assert.equal(err.type, 'span')
  assert.equal(err.children[0], '用法：/review on 或 /review off')
})

function toggleProps(overrides = {}) {
  const review = overrides.review === undefined ? { armed: false } : overrides.review
  return {
    useProjection: () => review,
    t: key => key,
    useAccess: overrides.allow === undefined ? () => true : () => overrides.allow,
    useSession: selector => selector({ removed: overrides.removed === true }),
    setArmed: async () => null,
    ...overrides.extra,
  }
}

test('toggle disables when the session cannot run commands or was removed', () => {
  const plugin = loadClient()
  const h = makeCtx(() => ({ ok: true, value: {} }))
  plugin.apply(h.ctx)
  const Toggle = h.registrations.find(r => r.options.name === 'conversation.input.left').component

  const ok = Toggle(toggleProps())
  const okButton = findEl(ok, n => n.type === 'button')
  assert.equal(okButton.props.disabled, false)
  assert.equal(okButton.props['data-armed'], 'false')

  const denied = Toggle(toggleProps({ allow: false }))
  assert.equal(findEl(denied, n => n.type === 'button').props.disabled, true)

  const removed = Toggle(toggleProps({ removed: true }))
  assert.equal(findEl(removed, n => n.type === 'button').props.disabled, true)

  const armed = Toggle(toggleProps({ review: { armed: true } }))
  const armedButton = findEl(armed, n => n.type === 'button')
  assert.equal(armedButton.props['data-armed'], 'true')
  assert.equal(armedButton.props['aria-pressed'], 'true')

  const running = Toggle(toggleProps({ review: { armed: true, consuming: true } }))
  const runningButton = findEl(running, n => n.type === 'button')
  assert.equal(runningButton.props.title, 'chip.running.title')

  const notLoaded = Toggle(toggleProps({ review: undefined, extra: { useProjection: () => undefined } }))
  assert.equal(findEl(notLoaded, n => n.type === 'button').props.disabled, true)
})
