# Talk to Claude Code in VS Code

Dictate a request, say "thanks Claude", and it is sent. When Claude finishes, a
voice tells you the result in a few sentences.

![The two buttons above Claude's input field](images/buttons.png)

## What you need

- Windows 11 and VS Code with the Claude Code extension, connected to WSL
- [AutoHotkey v2](https://www.autohotkey.com)
- [uv](https://docs.astral.sh/uv/) and the `claude` command in WSL, both in `~/.local/bin`

## Install

1. In WSL, install the speech tool and the hook:

   ```bash
   uv tool install edge-tts
   mkdir -p ~/.claude/hooks
   cp speak_answer.py ~/.claude/hooks/
   ```

2. Add the `hooks` part of [settings.example.json](settings.example.json) to
   `~/.claude/settings.json`. Keep what is already there.

3. Copy [ClaudeTalk.ahk](ClaudeTalk.ahk) to Windows and double-click it. To start
   it with Windows, put a shortcut into the folder that `shell:startup` opens.

4. Click into Claude's input field. Two buttons appear above it. Click the grey
   speaker once to turn speech on.

Optional, for speech that is made on your own PC:

```bash
uv tool install piper-tts
mkdir -p ~/.local/share/piper-voices
"$(uv tool dir)/piper-tts/bin/python" -m piper.download_voices \
  --download-dir ~/.local/share/piper-voices \
  en_US-lessac-high en_US-ryan-high en_GB-alan-medium \
  de_DE-thorsten-high de_DE-kerstin-medium
```

## Use

| Action | Result |
|---|---|
| Click the microphone, or press Win+H | Starts Windows dictation |
| Say "thanks Claude" or "danke Claude" | Sends the message, then listens again |
| Left click on the speaker | Turns speech on (orange) or off (grey) |
| Right click on the speaker | Menu: stop, engine, voice, speed, sample |

![The speaker menu](images/menu.png)

Answers are spoken in English or German. For another language, add its voices to
`DEFAULTS` and `SAMPLES`, and its code to `PROMPT`, in `speak_answer.py`.

## Optional: the extension's own microphone in WSL

The Claude Code extension has a microphone button (Ctrl+D) but hides it in WSL
windows. [claude-mic-patch](claude-mic-patch) turns it on in your installed copy:

```bash
./claude-mic-patch          # then reload the VS Code window
./claude-mic-patch --undo
```

Run it again after each extension update. The extension's code belongs to
Anthropic and isn't included here. Windows dictation works without this patch.

## Privacy

- **Rewriting:** each answer goes to Claude (Haiku) once more and uses some of your quota.
- **edge-tts:** the spoken text goes to Microsoft. This is not an official API and can
  stop working. If it fails, Piper steps in when it is installed.
- **Piper:** speech is made on your PC. It never falls back to edge-tts.

The prompt tells Haiku to leave out passwords, keys and contact details. That is not
a guarantee, so turn speech off for sensitive work.

## If something doesn't work

- **No speech:** look at `%LOCALAPPDATA%\ClaudeTalk\log.txt`, then reload the VS Code window.
- **No buttons:** the cursor must be in Claude's input field. The script looks for the
  name "Message input", which an extension update could change.
- **Wrong WSL distribution for the samples:** add `-d NAME` to `SampleCommand` in `ClaudeTalk.ahk`.

Not affiliated with Anthropic, Microsoft or AutoHotkey. Their names and logos belong to them.
