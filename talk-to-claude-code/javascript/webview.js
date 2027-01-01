// Claude Talk, page part. install.py puts this in front of the extension's
// webview/index.js. It sends by voice, turns the microphone back on, shows the
// speaker button with its menu and the waiting answers, and plays the speech that host.js passes on.
(() => {
  // ---------------------------------------------------------------- settings
  // Dictation rarely gets "Claude" right, so similar words count too.
  const NAME = '(?:claude|claudia|claud|cloud|clod|klaud|klaus)'
  const SEND_PHRASE = new RegExp(
    `\\b(?:thanks|thank you|danke|tante)[\\s,.]*${NAME}[\\s.!?]*$` +
      `|\\b${NAME}[\\s,.]*(?:thanks|thank you|danke|go)[\\s.!?]*$`, 'i')
  const QUIET_MS = 700 // the text must be unchanged this long before it is sent
  const RESTART_MS = 600 // pause before the microphone is turned on again
  const MENU = {
    engine: ['', [['edge-tts (Microsoft, online)', 'edge'], ['Piper (on this PC only)', 'piper']]],
    edge_en: ['English voice', [
      ['Ava (US, female)', 'en-US-AvaMultilingualNeural'], ['Emma (US, female)', 'en-US-EmmaMultilingualNeural'],
      ['Andrew (US, male)', 'en-US-AndrewMultilingualNeural'], ['Brian (US, male)', 'en-US-BrianMultilingualNeural'],
      ['Hollie (UK, female)', 'en-GB-HollieNeural'], ['Oliver (UK, male)', 'en-GB-OliverNeural']]],
    edge_de: ['German voice', [
      ['Ingrid (Austria, female)', 'de-AT-IngridNeural'], ['Jonas (Austria, male)', 'de-AT-JonasNeural'],
      ['Tanja (Germany, female)', 'de-DE-TanjaNeural'], ['Christoph (Germany, male)', 'de-DE-ChristophNeural'],
      ['Leni (Switzerland, female)', 'de-CH-LeniNeural'], ['Jan (Switzerland, male)', 'de-CH-JanNeural']]],
    piper_en: ['English voice', [
      ['Lessac (US, female)', 'en_US-lessac-high'], ['Ryan (US, male)', 'en_US-ryan-high'],
      ['Alan (UK, male)', 'en_GB-alan-medium']]],
    piper_de: ['German voice', [
      ['Thorsten (male)', 'de_DE-thorsten-high'], ['Kerstin (female)', 'de_DE-kerstin-medium']]],
    speed: ['Speed', [['Slow', '-15'], ['Normal', '0'], ['A bit faster', '8'], ['Fast', '25'], ['Very fast', '45']]],
  }

  // ------------------------------------------------------- talk to host.js
  // VS Code hands out this object only once, so the extension gets the same one.
  const original = globalThis.acquireVsCodeApi
  let api
  const acquire = () => (api ??= original())
  globalThis.acquireVsCodeApi = acquire
  const tell = (action, more) => acquire().postMessage({ type: 'claude_talk', action, ...more })

  let state = { on: false, settings: {} }
  window.addEventListener('message', event => {
    const message = event.data
    if (message?.type !== 'claude_talk') return
    event.stopImmediatePropagation()
    if (message.action === 'state') {
      state = message
      drawSpeaker()
    } else if (message.action === 'play') play(message.id, message.audio)
    else if (message.action === 'queue') showQueue(message.items, message.last)
    else if (message.action === 'stop') stop()
  }, true)

  // -------------------------------------------------------------- playback
  let audio, playing, wanted = 0
  const unlock = () => {
    audio ??= new AudioContext()
    if (audio.state === 'suspended') audio.resume().catch(() => {})
  }
  // Browsers only play sound after the person has clicked or typed once
  for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, unlock, true)

  function stop() {
    wanted++
    playing?.stop()
    playing = undefined
  }

  async function play(id, base64) {
    stop()
    const mine = wanted
    const ended = () => { if (mine === wanted) tell('ended', { id }) }
    try {
      unlock()
      const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0))
      const buffer = await audio.decodeAudioData(bytes.buffer)
      if (mine !== wanted) return
      playing = audio.createBufferSource()
      playing.buffer = buffer
      playing.connect(audio.destination)
      playing.onended = () => setTimeout(ended, 400) // a short pause between answers
      playing.start()
    } catch {
      ended() // not playable: go on with the next one
    }
  }

  // --------------------------------------------------------- send by voice
  const visible = element => element?.getClientRects().length > 0
  const findAll = selector => [...document.querySelectorAll(selector)].filter(visible)
  const input = () => findAll('[aria-label="Message input"]')[0]
  const stopButton = () => findAll('button[aria-label="Stop recording"]')[0]
  const micButton = () => findAll('button[aria-label="Voice dictation"]')[0]

  let lastText = '', changedAt = 0, armed = false, attempts = 0, sentAt = 0, recorded = false

  function checkInput() {
    const field = input()
    placeSpeaker(field)
    if (!field) return
    const text = field.textContent.trim()
    const now = Date.now()
    if (text !== lastText) {
      lastText = text
      changedAt = now
      if (!SEND_PHRASE.test(text)) {
        // Phrase gone right after our Enter: the message was sent
        if (sentAt && now - sentAt < 3000 && recorded) setTimeout(() => micButton()?.click(), RESTART_MS)
        armed = true
        attempts = sentAt = 0
        recorded = false
      }
      return
    }
    if (!armed || !SEND_PHRASE.test(text) || now - changedAt < QUIET_MS) return
    changedAt = now
    if (stopButton()) {
      // Let the last words arrive before sending
      recorded = true
      stopButton().click()
      return
    }
    sentAt = now
    // Second try with Ctrl, for people who send with Ctrl+Enter
    const key = { key: 'Enter', code: 'Enter', keyCode: 13, ctrlKey: attempts > 0, bubbles: true, cancelable: true }
    field.dispatchEvent(new KeyboardEvent('keydown', key))
    if (++attempts >= 3) armed = false
  }

  // -------------------------------------------------------- speaker button
  let speaker, menu, list, lastTimer
  const style = (element, css) => (Object.assign(element.style, css), element)

  function drawSpeaker() {
    if (!speaker) return
    speaker.style.background = state.on ? '#C6613F' : '#6B6B6B'
    speaker.title = `Spoken answers: ${state.on ? 'on' : 'off'} (right click: menu)`
    speaker.setAttribute('aria-pressed', String(state.on))
    speaker.querySelector('[data-waves]').style.display = state.on ? '' : 'none'
    speaker.querySelector('[data-cross]').style.display = state.on ? 'none' : ''
  }

  // The answers above the input field: the lowest one is being read, the others
  // wait above it. Each has a button to skip it.
  function showQueue(items, last) {
    if (!list) return
    clearTimeout(lastTimer)
    const rows = items.slice(0, 6).map(({ id, title }, index) => row(title, index === 0, id))
    if (items.length > 6) rows.push(row(`${items.length - 6} more`, false))
    if (!items.length && last) {
      // Leave the name a moment longer, to look it up after the last word
      rows.push(row(last, true))
      lastTimer = setTimeout(() => showQueue([]), 5000)
    }
    list.replaceChildren(...rows.reverse())
  }

  function row(title, isRead, id) {
    const element = style(document.createElement('div'), {
      display: 'flex', alignItems: 'center', maxWidth: '100%', height: '28px', boxSizing: 'border-box',
      padding: '0 4px 0 10px', borderRadius: '6px', fontSize: '12px', color: '#fff',
      background: isRead ? '#C6613F' : '#6B6B6B',
    })
    const name = style(document.createElement('span'), {
      overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', paddingRight: '6px',
    })
    name.textContent = title
    element.title = isRead ? `Reading the answer from: ${title}` : `Waiting: ${title}`
    element.append(name)
    if (id === undefined) return element
    const skip = style(document.createElement('button'), {
      flex: 'none', width: '20px', height: '20px', padding: '3px', border: '0', borderRadius: '4px',
      color: 'inherit', background: '#0003', cursor: 'pointer',
    })
    skip.type = 'button'
    skip.title = 'Skip this answer'
    skip.setAttribute('aria-label', `Skip the answer from ${title}`)
    skip.append(svg('svg', { viewBox: '0 0 14 14', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8 },
      svg('path', { d: 'M3 3l8 8M11 3l-8 8' })))
    skip.addEventListener('mousedown', event => event.preventDefault())
    skip.addEventListener('click', () => tell('skip', { id }))
    element.append(skip)
    return element
  }

  function svg(tag, attributes, ...children) {
    const element = document.createElementNS('http://www.w3.org/2000/svg', tag)
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value)
    element.append(...children)
    return element
  }

  function createSpeaker() {
    speaker = style(document.createElement('button'), {
      position: 'fixed', zIndex: 1000, width: '28px', height: '28px', padding: '5px', border: '0',
      borderRadius: '6px', color: '#fff', cursor: 'pointer',
    })
    speaker.type = 'button'
    speaker.setAttribute('aria-label', 'Spoken answers')
    speaker.append(svg('svg', { viewBox: '0 0 18 18', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5 },
      svg('path', { d: 'M2 7h3l4-3.5v11L5 11H2z' }),
      svg('path', { d: 'M11.5 6.5a3.5 3.5 0 0 1 0 5M13.5 4.5a6.5 6.5 0 0 1 0 9', 'data-waves': '' }),
      svg('path', { d: 'M12 7l4 4M16 7l-4 4', 'data-cross': '' })))
    // Keep the cursor in the input field
    speaker.addEventListener('mousedown', event => event.preventDefault())
    speaker.addEventListener('click', () => tell('toggle'))
    speaker.addEventListener('contextmenu', event => {
      event.preventDefault()
      event.stopPropagation()
      menu ? closeMenu() : openMenu()
    })
    list = style(document.createElement('div'), {
      position: 'fixed', zIndex: 1000, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px',
    })
    list.setAttribute('role', 'status')
    document.body.append(list, speaker)
    drawSpeaker()
    tell('hello')
  }

  function placeSpeaker(field) {
    if (!speaker && field) createSpeaker()
    if (!speaker) return
    speaker.style.display = field ? '' : 'none'
    list.style.display = field ? 'flex' : 'none'
    if (!field) return closeMenu()
    const box = (field.closest('form, fieldset') ?? field).getBoundingClientRect()
    style(speaker, { left: `${box.right - 28}px`, top: `${Math.max(0, box.top - 36)}px` })
    style(list, {
      right: `${window.innerWidth - box.right + 32}px`,
      bottom: `${window.innerHeight - Math.max(0, box.top - 36) - 28}px`,
      maxWidth: `${Math.max(60, Math.min(320, box.width - 40))}px`,
    })
  }

  function closeMenu() {
    menu?.remove()
    menu = undefined
  }

  function openMenu() {
    menu = style(document.createElement('div'), {
      position: 'fixed', zIndex: 1001, padding: '4px', borderRadius: '6px', fontSize: '12px',
      maxHeight: '80vh', overflowY: 'auto', color: 'var(--vscode-menu-foreground)',
      background: 'var(--vscode-menu-background)', border: '1px solid var(--vscode-widget-border, #8884)',
      boxShadow: '0 2px 8px #0006',
    })
    menu.setAttribute('role', 'menu')
    const block = (text, css) => Object.assign(style(document.createElement('div'), css), { textContent: text })
    const line = (label, action, checked) => {
      const item = block(label, { padding: '3px 14px 3px 22px', cursor: 'pointer', position: 'relative' })
      item.setAttribute('role', checked === undefined ? 'menuitem' : 'menuitemradio')
      if (checked !== undefined) item.setAttribute('aria-checked', String(checked))
      if (checked) item.append(block('•', { position: 'absolute', left: '8px', top: '3px' }))
      item.addEventListener('mouseenter', () => (item.style.background = 'var(--vscode-list-hoverBackground)'))
      item.addEventListener('mouseleave', () => (item.style.background = ''))
      item.addEventListener('mousedown', event => event.preventDefault())
      item.addEventListener('click', () => (closeMenu(), action()))
      menu.append(item)
    }
    const title = text => menu.append(block(text, { padding: '7px 8px 2px', opacity: '0.7', fontWeight: '600' }))
    const choices = (name, language) => {
      const [label, values] = MENU[name]
      if (label) title(label)
      for (const [text, value] of values) {
        line(text, () => tell('choose', { name, value, language }), state.settings[name] === value)
      }
    }
    const engine = state.settings.engine ?? 'edge'
    line('Stop and clear all', () => tell('stop'))
    title('Engine')
    choices('engine', 'en')
    choices(`${engine}_en`, 'en')
    choices(`${engine}_de`, 'de')
    choices('speed', 'en')
    title('Sample')
    line('English', () => tell('sample', { language: 'en' }))
    line('German', () => tell('sample', { language: 'de' }))
    document.body.append(menu)
    const box = speaker.getBoundingClientRect()
    style(menu, {
      left: `${Math.max(4, box.right - menu.offsetWidth)}px`,
      top: `${Math.max(4, box.top - menu.offsetHeight - 4)}px`,
    })
  }

  window.addEventListener('pointerdown', event => {
    if (menu && !menu.contains(event.target) && !speaker.contains(event.target)) closeMenu()
  }, true)
  window.addEventListener('keydown', event => {
    if (menu && event.key === 'Escape') {
      event.stopImmediatePropagation()
      closeMenu()
    }
  }, true)

  setInterval(checkInput, 200)
})()
