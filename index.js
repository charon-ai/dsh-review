/**
 * dsh-review — 宿主半部。
 *
 * 「复习模式」是一枚按会话、一次性生效的开关：
 *  - 浏览器里的开关通过 `/review on|off` 命令驱动；
 *  - 会话投影 `dsh-review` 从 command/run、command/done 与插件自己的上下文消息折叠出 armed 状态；
 *  - 下一条带资料（拖入的文件/图片附件、@ 引用、路径）的用户消息所在步骤，在 agent/pre-step 追加一条一次性任务说明；
 *  - 该说明入日志后，投影把 armed 置回 false（开关自动关闭）。
 *
 * 不导入任何 @deepseek-ai 包：依赖全部经 ctx 注入，Node 内置模块以外零依赖。
 */
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'

export const name = 'dsh-review'

export const inject = ['commands', 'sessionProjections', 'workingDirectory']

const PROJECTION_KEY = 'dsh-review'
const CONTEXT_SOURCE = 'dsh-review'

/** 复习模式注入给模型的任务说明（一次性，只对拼接它的那一步生效）。 */
export const REVIEW_INSTRUCTION = `【复习模式 · 本轮任务（一次性）】
用户在本轮开启了 DSH 的「复习模式」。请只针对本条消息：基于这条消息带来的资料与消息正文提出的要求，完成一次复习产出；正文若另有明确要求（重点、篇幅、语言、格式、题型），以正文为准。

1. 清点资料：本轮资料可能是用户直接拖进输入框的文件或图片附件，也可能是 @ 引用的文件/文件夹或写在正文里的路径。对附件按附件名称与保存路径读取；对 @ 文件和路径按磁盘路径读取；文件夹要递归读取里面的课件。支持 PPT/PPTX、PDF、Word（docx）、Markdown/文本与图片。资料中若有历年真题或样卷，单独标记为「真题」，其余作为课程资料。读不了的文件如实说明，不能编造内容。
2. 复习总结《复习总结》：逐章逐节覆盖全部知识点，并标注来源页码（如「第3章 存储器 P12–15」）；公式、表格、对比、易混点、必要图示齐全。建议结构：目录 → 各章知识点 → 易错易混 → 公式/定理速查 → 自检清单。
3. 模拟卷《模拟卷（含答案与评分）》：
   - 有真题：仿照所传真题的题型、题量、难度、考点分布与整体风格，另出一套新题（不要照抄原题），标注每题分值，总分默认 100 分（真题写明总分就按真题）。
   - 没有真题：按大学期末常见题型（选择、填空、简答、计算、综合）出题，满分 100 分。
   - 末尾附答案与评分标准，写明得分点。
4. 交付：在会话工作区 \`复习资料/<科目名>/\` 下生成 4 个文件：\`复习总结.docx\`、\`复习总结.pdf\`、\`模拟卷（含答案与评分）.docx\`、\`模拟卷（含答案与评分）.pdf\`。用可用的技能或脚本生成（有 office 技能就按它来），生成后检查 PDF 能打开、排版可读。最后用 present 交付文件并简短汇报。

约束：不改动原始资料；无法确认的内容如实标注；本轮试卷的考点必须来自本轮资料。`

/** 开关开着、但消息里没有可读资料时的提示任务（不消耗开关）。 */
export const NO_MATERIAL_NOTICE = `【复习模式 · 未检测到资料】
用户开启了复习模式，但这条消息里没有可读取的资料（没有拖入的文件/图片附件，没有 @ 引用的文件或文件夹，也没有能读到的文件路径）。请用中文一句话告诉用户：这次消息里没有带上可读的资料，所以没有生成复习总结和模拟卷；把课件或真题直接拖进输入框（也可以用 @ 引用）后再发送即可，复习模式仍处于开启状态。不要调用工具，不要生成文档。`

/**
 * 投影状态：
 *  - armed：开关是否亮着；
 *  - running：进行中的 /review 命令，用于与 command/done 配对；
 *  - consuming：本轮已消费掉这次开启（注入说明已入日志），等 turn/end 后自动关闭。
 */
export const reviewProjection = {
  key: PROJECTION_KEY,
  stateVersion: 2,
  // 注册表只要求 .parse；状态完全由本插件的折叠函数产生。
  stateSchema: { parse: value => value },
  init: () => ({ armed: false, running: null, consuming: false }),
  apply(state, event) {
    const data = event.data
    if (event.type === 'command/run' && data !== undefined && data.name === 'review') {
      const wanted = (data.args ?? '').trim() === 'on'
      return { armed: state.armed, running: { commandId: data.commandId, wanted }, consuming: state.consuming }
    }
    if (event.type === 'command/done' && state.running !== null && data !== undefined
      && data.commandId === state.running.commandId) {
      if (data.kind !== 'success') return { armed: state.armed, running: null, consuming: state.consuming }
      return { armed: state.running.wanted, running: null, consuming: false }
    }
    if (event.type === 'user/message' && data !== undefined && data.source !== undefined
      && data.source.kind === CONTEXT_SOURCE && data.source.consume === true) {
      if (!state.armed || state.consuming) return state
      return { armed: state.armed, running: state.running, consuming: true }
    }
    if (event.type === 'turn/end' && state.consuming) {
      return { armed: false, running: state.running, consuming: false }
    }
    return state
  },
  wire: {
    viewSchema: { parse: value => value },
    // 直接复用状态引用：状态未变时 view 引用不变，投影不会多余发布。
    view: state => state,
  },
}

// ───────────────────────── 资料引用识别 ─────────────────────────

const PATH_RE = /[A-Za-z]:[\\/][^\s"'<>|?*，。；：、！？（）【】]+|\\\\[^\s"'<>|?*，。；：、！？（）【】]+|(?:~|\.{1,2})[\\/][^\s"'<>|?*，。；：、！？（）【】]+/gu
const TRAILING_PUNCTUATION_RE = /[，。；、,.;:!?！？）)】\]]+$/u
const MENTION_DELIMITER_RE = /[\s(（\[【"'，。；：、,;:]/
const MENTION_TOKEN_STOP_RE = /[\s，。；：、！？（）【】"'<>@]/

/** 把引用 token 变成绝对路径；不是文件系统引用时返回 undefined。 */
function candidatePath(token, cwd) {
  let value = token.trim()
  if (value === '') return undefined
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1)
  }
  value = value.replace(TRAILING_PUNCTUATION_RE, '')
  if (value === '') return undefined
  // URL、dsh-session: 等带 scheme 的 token 不是文件引用；但 Windows 盘符（D:\…）要保留。
  if (/^[a-z][a-z0-9+.-]*:/iu.test(value) && !/^[a-z]:[\\/]/iu.test(value)) return undefined
  if (value.startsWith('~')) {
    value = join(homedir(), value.slice(1))
  } else if (!isAbsolute(value)) {
    value = resolve(cwd, value)
  }
  return value
}

function pathExists(value) {
  try {
    return existsSync(value)
  } catch {
    return false
  }
}

/**
 * 列出文本里每个 @ 引用：`@path`、`@"path with spaces"`，以及桌面端拖入带空格文件夹时
 * 引号未闭合的目录 chip（`@"D:\My Folder\` 后接正文）。@ 前必须是行首或分隔符，避免邮箱误判。
 * @param text - 用户消息的文本块。
 * @returns 候选 token 及引号是否未闭合。
 */
export function mentionTokens(text) {
  const tokens = []
  let previousEnd = -1 // 上一个 token 的结束位置，允许相邻 chip（@a@b）紧挨着出现
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '@') continue
    const previous = i === 0 ? '' : text[i - 1]
    if (previous !== '' && !MENTION_DELIMITER_RE.test(previous) && i !== previousEnd) continue
    if (text[i + 1] === '"') {
      const close = text.indexOf('"', i + 2)
      if (close === -1) {
        tokens.push({ raw: text.slice(i + 2), unterminatedQuote: true })
        break
      }
      tokens.push({ raw: text.slice(i + 2, close), unterminatedQuote: false })
      i = close
      previousEnd = close + 1
      continue
    }
    let end = i + 1
    while (end < text.length && !MENTION_TOKEN_STOP_RE.test(text[end])) end++
    tokens.push({ raw: text.slice(i + 1, end), unterminatedQuote: false })
    i = end - 1
    previousEnd = end
  }
  return tokens
}

/** 引号未闭合的目录 chip 会把后续正文并进 token；从尾部逐步退回，找到存在的前缀即算资料。 */
function pathOrExistingPrefix(value) {
  if (pathExists(value)) return true
  let rest = value
  for (let step = 0; step < 200 && rest.length > 3; step++) {
    rest = rest.slice(0, -1)
    if (pathExists(rest)) return true
  }
  return false
}

/**
 * 这条用户消息是否引用了可读的复习资料。
 * 非文本块（拖入的文件、图片等附件）视为资料；文本块里识别 @ 引用（含拖入文件生成的路径引用）与路径。
 */
export function messageHasMaterials(message, cwd) {
  if (message === undefined || message === null || !Array.isArray(message.content)) return false
  for (const block of message.content) {
    if (block === null || typeof block !== 'object') continue
    if (block.type !== 'text') return true
    const text = typeof block.text === 'string' ? block.text : ''
    if (text === '') continue
    for (const token of mentionTokens(text)) {
      if (token.raw === '') continue
      const value = candidatePath(token.raw, cwd)
      if (value === undefined) continue
      if (pathExists(value)) return true
      if (token.unterminatedQuote && pathOrExistingPrefix(value)) return true
    }
    let match
    PATH_RE.lastIndex = 0
    while ((match = PATH_RE.exec(text)) !== null) {
      const value = candidatePath(match[0], cwd)
      if (value !== undefined && pathExists(value)) return true
    }
  }
  return false
}

function isHumanPrompt(message) {
  return message !== undefined && message !== null
    && message.role === 'user'
    && message.source !== undefined && message.source !== null && message.source.kind === 'user'
    && Array.isArray(message.content) && message.content.length > 0
}

/** 构造注入的上下文消息；consume=true 的那条会让投影自动关闭开关。 */
export function buildReviewMessage(withMaterials) {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: withMaterials ? REVIEW_INSTRUCTION : NO_MATERIAL_NOTICE }],
    source: {
      kind: CONTEXT_SOURCE,
      form: 'notice',
      summary: withMaterials
        ? '复习模式：基于本轮引用的资料生成复习总结与模拟卷'
        : '复习模式：本轮消息没有引用可读资料',
      consume: withMaterials,
    },
  }
}

// ───────────────────────── 插件入口 ─────────────────────────

export async function apply(ctx) {
  // 注册投影：带 wire 视图，浏览器端 useProjection('dsh-review') 可直接读取。
  const projection = await ctx.sessionProjections.register(reviewProjection)

  ctx.effect(() => ctx.commands.register({
    definitionId: 'dsh-review',
    name: 'review',
    description: '复习模式：下一条带 @ 资料的消息生成复习总结文档与模拟卷',
    input: { hint: '[on|off]' },
    handler: ({ rawInput }) => {
      const arg = (rawInput ?? '').trim()
      if (arg === 'on') {
        return { kind: 'success', text: '复习模式已开启：下一条带资料的消息会产出复习总结与模拟卷。' }
      }
      if (arg === 'off') return { kind: 'success', text: '复习模式已关闭。' }
      return { kind: 'error', text: '用法：/review on 或 /review off' }
    },
  }), 'dsh-review: command')

  ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next()
    if (decision.kind !== 'enter' || payload.signal.aborted) return decision

    let state
    try {
      state = projection.stateOf(payload.agent.session)
    } catch {
      return decision
    }
    if (state === undefined || state === null || state.armed !== true || state.consuming === true) return decision

    const humans = decision.messages.filter(isHumanPrompt)
    if (humans.length === 0) return decision

    let cwd = process.cwd()
    try {
      const resolved = ctx.workingDirectory.get(payload.agent.session)
      if (typeof resolved === 'string' && resolved !== '') cwd = resolved
    } catch { /* 保留 process.cwd() 兜底 */ }

    let hasMaterials = false
    for (const message of humans) {
      if (messageHasMaterials(message, cwd)) {
        hasMaterials = true
        break
      }
    }

    return { ...decision, messages: [...decision.messages, buildReviewMessage(hasMaterials)] }
  })
}
