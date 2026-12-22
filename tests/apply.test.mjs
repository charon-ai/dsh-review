import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply, reviewProjection } from '../index.js'

const dir = mkdtempSync(join(tmpdir(), 'dsh-review-apply-'))
const file = join(dir, '第一章.pptx')
writeFileSync(file, 'x')

function makeHarness() {
  const commands = []
  let preStep
  const ctx = {
    sessionProjections: {
      async register() {
        return { stateOf: session => session.state }
      },
    },
    commands: {
      register(definition) {
        commands.push(definition)
        return () => {}
      },
    },
    effect(fn) { return fn() },
    on(event, handler) {
      if (event === 'agent/pre-step') preStep = handler
      return () => {}
    },
    workingDirectory: { get: () => dir },
  }
  return { ctx, commands, getPreStep: () => preStep }
}

function event(type, data) { return { type, data } }

function arm(session, id) {
  session.state = reviewProjection.apply(session.state, event('command/run', { commandId: id, name: 'review', args: ' on' }))
  session.state = reviewProjection.apply(session.state, event('command/done', { commandId: id, kind: 'success' }))
}

const human = text => ({ id: 'm1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] })

test('apply registers the review command', async () => {
  const h = makeHarness()
  await apply(h.ctx)
  assert.equal(h.commands.length, 1)
  assert.equal(h.commands[0].name, 'review')
  assert.equal(h.commands[0].handler({ rawInput: ' on' }).kind, 'success')
  assert.equal(h.commands[0].handler({ rawInput: ' what' }).kind, 'error')
  assert.equal(typeof h.getPreStep(), 'function')
})

test('armed + message with materials injects consuming instruction; next step is clean', async () => {
  const h = makeHarness()
  await apply(h.ctx)
  const session = { state: reviewProjection.init() }
  const agent = { session }
  arm(session, 'c1')
  assert.equal(session.state.armed, true)

  const decision = { kind: 'enter', messages: [human(`@${file} 帮我生成复习资料`)] }
  const out = await h.getPreStep()({ agent, signal: new AbortController().signal }, async () => decision)
  assert.equal(out.messages.length, 2)
  const injected = out.messages[1]
  assert.equal(injected.role, 'user')
  assert.equal(injected.source.kind, 'dsh-review')
  assert.equal(injected.source.consume, true)
  assert.match(injected.content[0].text, /复习模式/)
  assert.match(injected.content[0].text, /模拟卷/)

  // 日志记下这条上下文消息后，投影把开关自动复位。
  session.state = reviewProjection.apply(session.state, event('user/message', injected))
  assert.equal(session.state.consuming, true)

  const next = { kind: 'enter', messages: [] }
  const after = await h.getPreStep()({ agent, signal: new AbortController().signal }, async () => next)
  assert.equal(after, next)

  // 同一回合的后续 step 即使又有人类消息，也不得二次注入。
  const steer = { kind: 'enter', messages: [human(`@${file} 补一句`)] }
  const during = await h.getPreStep()({ agent, signal: new AbortController().signal }, async () => steer)
  assert.equal(during, steer)

  // 本轮生成结束（turn/end）后开关自动关闭。
  session.state = reviewProjection.apply(session.state, event('turn/end', { turn: 1, reason: { kind: 'completed' } }))
  assert.equal(session.state.armed, false)
  assert.equal(session.state.consuming, false)
})

test('armed + message without materials injects a notice that keeps the switch on', async () => {
  const h = makeHarness()
  await apply(h.ctx)
  const session = { state: reviewProjection.init() }
  const agent = { session }
  arm(session, 'c2')

  const decision = { kind: 'enter', messages: [human('直接给我出题吧')] }
  const out = await h.getPreStep()({ agent, signal: new AbortController().signal }, async () => decision)
  assert.equal(out.messages.length, 2)
  const injected = out.messages[1]
  assert.equal(injected.source.consume, false)
  assert.match(injected.content[0].text, /未检测到资料/)

  session.state = reviewProjection.apply(session.state, event('user/message', injected))
  assert.equal(session.state.armed, true)
})

test('unarmed pre-step is untouched', async () => {
  const h = makeHarness()
  await apply(h.ctx)
  const session = { state: reviewProjection.init() }
  const decision = { kind: 'enter', messages: [human(`@${file} 复习`)] }
  const out = await h.getPreStep()({ agent: { session }, signal: new AbortController().signal }, async () => decision)
  assert.equal(out, decision)
})

test.after(() => rmSync(dir, { recursive: true, force: true }))
