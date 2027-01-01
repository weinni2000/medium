// Claude Talk, extension part. install.py puts this in front of extension.js.
// It passes the speech that speak_answer.py makes to Claude's page, and keeps
// the settings that the speaker menu changes.
;(() => {
  const fs = require('fs')
  const os = require('os')
  const path = require('path')
  const { execFile } = require('child_process')
  const vscode = require('vscode')

  const DIR = process.env.CLAUDE_TALK_DIR || path.join(os.homedir(), '.claude', 'claude-talk')
  const HOOK = process.env.CLAUDE_TALK_HOOK || path.join(os.homedir(), '.claude', 'hooks', 'speak_answer.py')
  const ON = path.join(DIR, 'on')
  const INI = path.join(DIR, 'voice.ini')
  // Keep these in step with DEFAULTS in speak_answer.py
  const DEFAULTS = {
    engine: 'edge', speed: '8',
    edge_en: 'en-US-AvaMultilingualNeural', edge_de: 'de-AT-IngridNeural',
    piper_en: 'en_US-lessac-high', piper_de: 'de_DE-thorsten-high',
  }
  const pages = new Map() // webview -> its view, once our page part has said hello

  function settings() {
    const found = {}
    try {
      for (const line of fs.readFileSync(INI, 'utf8').split(/\r?\n/)) {
        const [, name, value] = /^(\w+)\s*=\s*(.*?)\s*$/.exec(line) ?? []
        if (name in DEFAULTS) found[name] = value
      }
    } catch {}
    return { ...DEFAULTS, ...found }
  }

  const send = (webview, message) =>
    Promise.resolve(webview.postMessage({ type: 'claude_talk', ...message })).catch(() => {})
  const sendAll = message => { for (const webview of pages.keys()) send(webview, message) }
  const state = () => ({ action: 'state', on: fs.existsSync(ON), settings: settings() })

  const sample = language => execFile('python3', [HOOK, '--sample', language === 'de' ? 'de' : 'en'],
    { env: { ...process.env, CLAUDE_TALK_DIR: DIR } }, () => {})

  function receive(view, webview, message) {
    if (message.action === 'hello') {
      putBack(webview)
      pages.set(webview, view)
      send(webview, state())
      next()
    } else if (message.action === 'stop') clear()
    else if (message.action === 'skip') skip(message.id)
    else if (message.action === 'ended' && message.id === current?.id) {
      const last = current.title
      current = undefined
      next(last)
    }
    else if (message.action === 'sample') sample(message.language)
    else if (message.action === 'toggle') {
      if (fs.existsSync(ON)) {
        fs.unlinkSync(ON)
        clear()
      } else fs.writeFileSync(ON, '')
      sendAll(state())
    } else if (message.action === 'choose' && message.name in DEFAULTS && /^[\w-]+$/.test(message.value)) {
      const all = { ...settings(), [message.name]: message.value }
      fs.writeFileSync(INI, '[voice]\n' + Object.entries(all).map(([k, v]) => `${k}=${v}\n`).join(''))
      sendAll(state())
      sample(message.language)
    }
  }

  // --------------------------------------------- one answer after the other
  // The queue is kept here and not in a page, so that every page shows the same
  // list and only one of them speaks.
  const queue = [] // waiting answers: { id, title, audio }
  let current // the one being read, with the webview that plays it

  function next(last) {
    if (!current && queue.length && pages.size) {
      const webview = [...pages].find(([, view]) => view.visible)?.[0] ?? pages.keys().next().value
      current = { ...queue.shift(), webview }
      send(webview, { action: 'play', id: current.id, audio: current.audio })
    }
    const items = [current, ...queue].filter(Boolean).map(({ id, title }) => ({ id, title }))
    sendAll({ action: 'queue', items, last })
  }

  function skip(id) {
    const waiting = queue.findIndex(item => item.id === id)
    if (waiting >= 0) queue.splice(waiting, 1)
    if (current?.id === id) {
      send(current.webview, { action: 'stop' })
      current = undefined
    }
    next()
  }

  function clear() {
    queue.length = 0
    skip(current?.id)
  }

  // Its page was closed or loaded again: read the answer once more elsewhere
  function putBack(webview) {
    if (current?.webview !== webview) return
    queue.unshift(current)
    current = undefined
  }

  // ------------------------------------------------- pick up new speech
  let lastState = ''
  function poll() {
    if (!pages.size) return
    const now = JSON.stringify(state())
    if (now !== lastState) { // another window may have changed it
      lastState = now
      sendAll(JSON.parse(now))
    }
    const files = fs.readdirSync(DIR).filter(name => name.startsWith('speech-')).sort()
    for (const name of files) pickUp(name)
  }

  function pickUp(name) {
    // The window in front goes first, so that only one of several windows speaks
    const age = Date.now() - fs.statSync(path.join(DIR, name)).mtimeMs
    if (!vscode.window.state.focused && age < 1500) return
    const taken = path.join(DIR, `taken-${process.pid}`)
    fs.renameSync(path.join(DIR, name), taken) // fails if another window was faster
    const audio = fs.readFileSync(taken).toString('base64')
    fs.unlinkSync(taken)
    const id = path.parse(name).name.replace('speech-', '')
    const isSample = id.endsWith('-sample')
    let title = isSample ? 'Voice sample' : ''
    const titleFile = path.join(DIR, `title-${id}`)
    if (fs.existsSync(titleFile)) {
      title = fs.readFileSync(titleFile, 'utf8')
      fs.unlinkSync(titleFile)
    }
    if (age > 60_000 || !(fs.existsSync(ON) || isSample)) return
    queue[isSample ? 'unshift' : 'push']({ id, title: title || 'Unnamed task', audio })
    next()
  }

  // ------------------------------------------- get to know Claude's pages
  // Gives the extension a view whose webview hides our messages from it
  function attach(view) {
    const { webview } = view
    const isOurs = message => message?.type === 'claude_talk'
    webview.onDidReceiveMessage(message => { if (isOurs(message)) receive(view, webview, message) })
    view.onDidDispose(() => {
      pages.delete(webview)
      putBack(webview)
      next()
    })
    const listen = (handler, self, disposables) =>
      webview.onDidReceiveMessage(message => { if (!isOurs(message)) handler.call(self, message) },
        undefined, disposables)
    return wrap(view, { webview: wrap(webview, { onDidReceiveMessage: listen }) })
  }

  // The same object, except for the given properties. Built on an empty target,
  // because VS Code's objects are frozen and a proxy may not lie about those.
  const wrap = (object, changed) => new Proxy({}, {
    get(_, name) {
      if (Object.hasOwn(changed, name)) return changed[name]
      const value = Reflect.get(object, name, object)
      return typeof value === 'function' ? value.bind(object) : value
    },
    set: (_, name, value) => Reflect.set(object, name, value, object),
    has: (_, name) => name in object,
  })

  const { window } = vscode
  const { registerWebviewViewProvider, createWebviewPanel, registerWebviewPanelSerializer } = window
  window.registerWebviewViewProvider = (id, provider, options) =>
    registerWebviewViewProvider(id, !/^claudeVSCodeSidebar/.test(id) ? provider : {
      resolveWebviewView: (view, ...rest) => provider.resolveWebviewView(attach(view), ...rest),
    }, options)
  window.createWebviewPanel = (type, ...rest) => {
    const panel = createWebviewPanel(type, ...rest)
    return type === 'claudeVSCodePanel' ? attach(panel) : panel
  }
  window.registerWebviewPanelSerializer = (type, serializer) =>
    registerWebviewPanelSerializer(type, type !== 'claudeVSCodePanel' ? serializer : {
      deserializeWebviewPanel: (panel, ...rest) => serializer.deserializeWebviewPanel(attach(panel), ...rest),
    })

  fs.mkdirSync(DIR, { recursive: true })
  setInterval(() => { try { poll() } catch {} }, 300).unref()
})();
