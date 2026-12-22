window.__ModuleLoader__.load({
  id: 'dsh-review',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'dsh-review'

    const ZH = {
      'chip.label': '复习模式',
      'chip.on.title': '复习模式已开启：下一条带资料的消息（拖入文件/图片，或 @ 引用）会生成复习总结与模拟卷；点击关闭',
      'chip.running.title': '复习模式：本轮正在生成复习总结与模拟卷，本轮结束后自动关闭',
      'chip.off.title': '开启复习模式：下一条带资料的消息（拖入文件/图片，或 @ 引用）会生成复习总结与模拟卷',
      'chip.on.aria': '复习模式已开启，按下关闭',
      'chip.off.aria': '开启复习模式',
      'chip.loading.title': '复习模式状态加载中',
      'chip.unavailable.title': '当前会话不可用：只读或已移除的会话无法切换复习模式',
      'chip.failed': '操作失败',
    }
    const EN = {
      'chip.label': 'Review mode',
      'chip.on.title': 'Review mode is on: the next message with materials (dropped files/images or @ mentions) will produce a review summary and practice paper; click to turn off',
      'chip.running.title': 'Review mode: generating the review summary and practice paper for this turn; it turns off when the turn ends',
      'chip.off.title': 'Turn on Review mode: the next message with materials (dropped files/images or @ mentions) will produce a review summary and practice paper',
      'chip.on.aria': 'Review mode on, press to turn off',
      'chip.off.aria': 'Turn on Review mode',
      'chip.loading.title': 'Loading Review mode state',
      'chip.unavailable.title': 'Unavailable in a read-only or removed session',
      'chip.failed': 'Action failed',
    }

    const CSS = `
.dsh-review-toggle{display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 8px;border:none;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:20px;font-weight:500;cursor:pointer;white-space:nowrap;flex:0 0 auto}
.dsh-review-toggle:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.dsh-review-toggle:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
.dsh-review-toggle:disabled{color:var(--dsw-alias-label-dimmed);cursor:default;opacity:.6}
.dsh-review-toggle[data-armed="true"]{background:var(--dsw-alias-state-business-tertiary);color:var(--dsw-alias-state-business-primary)}
.dsh-review-toggle[data-armed="true"]:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-business-tertiary),var(--dsw-alias-state-business-primary) 6%)}
.dsh-review-glyph{display:inline-flex;flex:0 0 auto;color:currentColor}
.dsh-review-error{color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:18px}
`

    function Glyph() {
      return h('svg', {
        viewBox: '0 0 16 16', width: 15, height: 15, fill: 'none', 'aria-hidden': true,
      },
      h('path', {
        d: 'M3.5 2.2h5.4l3.6 3.4v8.2H3.5z', stroke: 'currentColor', strokeWidth: 1.3,
        strokeLinejoin: 'round',
      }),
      h('path', {
        d: 'M8.9 2.2v3.4h3.6', stroke: 'currentColor', strokeWidth: 1.3, strokeLinejoin: 'round',
      }),
      h('path', {
        d: 'M5.5 8.1h5M5.5 10.5h3.3', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round',
      }))
    }

    function ReviewToggle(props) {
      // Host-computed projection: { armed: boolean, running: ... } or undefined until loaded.
      const review = props.useProjection('dsh-review')
      const loaded = review !== undefined && review !== null
      const armed = loaded && review.armed === true
      const consuming = loaded && review.consuming === true
      const t = props.t !== undefined ? props.t : props.tr
      // 只读/被移除的会话：命令执行没有权限时禁用开关，或会话已被 Host 移除。
      const denied = props.useAccess !== undefined && props.useAccess('commands/execute') === false
      const removed = props.useSession !== undefined
        && props.useSession(function (snapshot) { return snapshot !== undefined && snapshot.removed === true })
      const usable = loaded && !denied && !removed

      const busyState = React.useState(false)
      const busy = busyState[0]
      const setBusy = busyState[1]
      const errorState = React.useState(null)
      const error = errorState[0]
      const setError = errorState[1]
      const aliveRef = React.useRef(true)

      React.useEffect(function () {
        aliveRef.current = true
        return function () { aliveRef.current = false }
      }, [])

      const onClick = function () {
        if (busy || !usable) return
        setBusy(true)
        setError(null)
        Promise.resolve(props.setArmed(!armed)).then(function (failure) {
          if (!aliveRef.current) return
          setBusy(false)
          setError(failure === undefined ? null : failure)
        }, function (reason) {
          if (!aliveRef.current) return
          setBusy(false)
          setError(reason && reason.message ? reason.message : String(reason))
        })
      }

      const title = !loaded
        ? t('chip.loading.title')
        : (denied || removed
            ? t('chip.unavailable.title')
            : (armed ? (consuming ? t('chip.running.title') : t('chip.on.title')) : t('chip.off.title')))

      return h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px' } },
        h('style', null, CSS),
        h('button', {
          type: 'button',
          className: 'dsh-review-toggle',
          'data-armed': armed ? 'true' : 'false',
          'aria-pressed': armed ? 'true' : 'false',
          'aria-label': armed ? t('chip.on.aria') : t('chip.off.aria'),
          title,
          disabled: busy || !usable,
          onClick,
        },
        h('span', { className: 'dsh-review-glyph' }, h(Glyph)),
        t('chip.label')),
        error !== null
          ? h('span', { className: 'dsh-review-error', role: 'status', title: error }, t('chip.failed'))
          : null)
    }

    // /review 是开关的内部通道：成功的命令条不进入对话流；错误仍显示。
    function ReviewCommandRow(props) {
      const command = props.node
      const outcome = command !== undefined && command !== null ? command.outcome : null
      if (outcome === null || outcome === undefined || outcome.kind !== 'error') return null
      return h('span', {
        role: 'status',
        style: { color: 'var(--dsw-alias-state-error-primary)', fontSize: '12px', lineHeight: '18px' },
      }, outcome.text !== undefined ? outcome.text : 'command failed')
    }

    return {
      inject: ['slots', 'remote', 'remote.commands', 'locale'],
      apply(ctx) {
        ctx.effect(function () {
          return ctx.locale.register(NS, { zh: ZH, en: EN })
        }, 'dsh-review: dictionaries')

        const boundT = ctx.locale.bind(NS)

        ctx.slots.inject('conversation.input.left', function () {
          return ctx.slots.register({
            name: 'conversation.input.left',
            id: 'dsh-review',
            order: -100,
            locale: NS,
            inject(sessionId) {
              return {
                tr: boundT,
                setArmed: async function (next) {
                  try {
                    const result = await ctx.remote.commands.execute(
                      sessionId, next ? '/review on' : '/review off', [],
                    )
                    if (!result.ok) {
                      return (result.error && result.error.message ? result.error.message : 'command failed')
                        + ' (' + (result.error && result.error.code ? result.error.code : 'unknown') + ')'
                    }
                    if (result.value === undefined) return 'unknown command: /review'
                    if (result.value.result && result.value.result.kind === 'error') {
                      return result.value.result.text || 'command failed'
                    }
                    return null
                  } catch (reason) {
                    return reason && reason.message ? reason.message : String(reason)
                  }
                },
              }
            },
          }, ReviewToggle)
        })

        ctx.slots.inject('conversation.chat.commandview', function () {
          return ctx.slots.register({
            name: 'conversation.chat.commandview',
            key: 'review',
          }, ReviewCommandRow)
        })
      },
    }
  },
})
