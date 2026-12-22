import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { reviewProjection, messageHasMaterials, buildReviewMessage } from '../index.js'

const dir = mkdtempSync(join(tmpdir(), 'dsh-review-test-'))
const file = join(dir, '第二章 存储器.pptx')
writeFileSync(file, 'x')
mkdirSync(join(dir, '课件'))
writeFileSync(join(dir, '课件', '第1章.pptx'), 'x')

test('messageHasMaterials: @ mention with spaces quoted', () => {
  const message = { content: [{ type: 'text', text: `帮我总结 @"${file}" 的重点` }] }
  assert.equal(messageHasMaterials(message, dir), true)
})

test('messageHasMaterials: plain absolute path', () => {
  const message = { content: [{ type: 'text', text: `资料在 ${dir}\\课件，请生成` }] }
  assert.equal(messageHasMaterials(message, dir), true)
})

test('messageHasMaterials: @ folder', () => {
  const message = { content: [{ type: 'text', text: `@${join(dir, '课件')} 生成复习资料` }] }
  assert.equal(messageHasMaterials(message, dir), true)
})

test('messageHasMaterials: no material', () => {
  const message = { content: [{ type: 'text', text: '帮我生成一份复习资料' }] }
  assert.equal(messageHasMaterials(message, dir), false)
})

test('messageHasMaterials: email does not count', () => {
  const message = { content: [{ type: 'text', text: '联系 me@example.com 获取' }] }
  assert.equal(messageHasMaterials(message, dir), false)
})

test('messageHasMaterials: image attachment counts', () => {
  const message = { content: [{ type: 'image', attachmentId: 'a' }] }
  assert.equal(messageHasMaterials(message, dir), true)
})

test('messageHasMaterials: nonexistent path does not count', () => {
  const message = { content: [{ type: 'text', text: `@${join(dir, 'missing.pptx')} 复习` }] }
  assert.equal(messageHasMaterials(message, dir), false)
})

test('messageHasMaterials: dropped file attachment (file block) counts', () => {
  const message = { content: [{ type: 'file', attachment: { name: '第1章.pptx' } }] }
  assert.equal(messageHasMaterials(message, dir), true)
})

test('messageHasMaterials: desktop drag chip for a folder (trailing slash)', () => {
  const message = { content: [{ type: 'text', text: `@${join(dir, '课件')}/ 生成复习资料` }] }
  assert.equal(messageHasMaterials(message, dir), true)
})

test('messageHasMaterials: adjacent drag chips without spaces still count', () => {
  const a = join(dir, '课件', '第1章.pptx')
  const b = join(dir, 'other.pptx')
  writeFileSync(b, 'x')
  const message = { content: [{ type: 'text', text: `@${a}@${b} 生成复习资料` }] }
  assert.equal(messageHasMaterials(message, dir), true)
})

test('messageHasMaterials: unterminated quoted folder chip with spaces in path counts', () => {
  const spaced = join(dir, 'My Folder')
  mkdirSync(spaced, { recursive: true })
  writeFileSync(join(spaced, 'a.pptx'), 'x')
  const message = { content: [{ type: 'text', text: `@"${spaced}\\ 重点第5章` }] }
  assert.equal(messageHasMaterials(message, dir), true)
})

test('projection: on -> armed, consume message -> consuming, turn end -> off', () => {
  let s = reviewProjection.init()
  s = reviewProjection.apply(s, { type: 'command/run', data: { commandId: 'c1', name: 'review', args: ' on' } })
  assert.equal(s.armed, false)
  s = reviewProjection.apply(s, { type: 'command/done', data: { commandId: 'c1', kind: 'success' } })
  assert.equal(s.armed, true)
  assert.equal(s.consuming, false)
  assert.equal(s.running, null)
  const msg = buildReviewMessage(true)
  s = reviewProjection.apply(s, { type: 'user/message', data: msg })
  // 本轮生成期间开关仍亮着，但已不能再触发第二次注入。
  assert.equal(s.armed, true)
  assert.equal(s.consuming, true)
  s = reviewProjection.apply(s, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  assert.equal(s.armed, false)
  assert.equal(s.consuming, false)
})

test('projection: no-material notice keeps armed', () => {
  let s = reviewProjection.init()
  s = reviewProjection.apply(s, { type: 'command/run', data: { commandId: 'c1', name: 'review', args: 'on' } })
  s = reviewProjection.apply(s, { type: 'command/done', data: { commandId: 'c1', kind: 'success' } })
  s = reviewProjection.apply(s, { type: 'user/message', data: buildReviewMessage(false) })
  assert.equal(s.armed, true)
  assert.equal(s.consuming, false)
})

test('projection: off command disarms; unrelated events return same ref', () => {
  let s = reviewProjection.init()
  s = reviewProjection.apply(s, { type: 'command/run', data: { commandId: 'c1', name: 'review', args: 'on' } })
  s = reviewProjection.apply(s, { type: 'command/done', data: { commandId: 'c1', kind: 'success' } })
  const same = reviewProjection.apply(s, { type: 'assistant/message', data: {} })
  assert.equal(same, s)
  s = reviewProjection.apply(s, { type: 'command/run', data: { commandId: 'c2', name: 'review', args: ' off' } })
  s = reviewProjection.apply(s, { type: 'command/done', data: { commandId: 'c2', kind: 'success' } })
  assert.equal(s.armed, false)
})

test('projection: failed command keeps state', () => {
  let s = reviewProjection.init()
  s = reviewProjection.apply(s, { type: 'command/run', data: { commandId: 'c1', name: 'review', args: ' what' } })
  s = reviewProjection.apply(s, { type: 'command/done', data: { commandId: 'c1', kind: 'error' } })
  assert.equal(s.armed, false)
  assert.equal(s.running, null)
})

test.after(() => rmSync(dir, { recursive: true, force: true }))
