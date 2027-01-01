#!/usr/bin/env python3
"""Build Claude Talk into your installed Claude Code VS Code extension, so that
AutoHotkey isn't needed.

  ./install.py          install or update, then reload the VS Code window
  ./install.py --undo   remove it again

Run it again after each extension update. Unofficial: an update can break it.
None of the extension's own code is changed, ours is put in front of it.
"""
import glob
import os
import re
import shutil
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
START, END = "/* claude-talk start */\n", "\n/* claude-talk end */\n"
OURS = re.compile(re.escape(START) + ".*?" + re.escape(END), re.S)
PARTS = {"extension.js": "host.js", "webview/index.js": "webview.js"}


def extensions():
    if os.environ.get("CLAUDE_TALK_EXTENSION"):
        return [Path(os.environ["CLAUDE_TALK_EXTENSION"])]
    found = []
    for folder in (".vscode-server", ".vscode"):
        found += glob.glob(str(Path.home() / folder / "extensions/anthropic.claude-code-*"))
    return [Path(f) for f in found]


def write(path, text):
    tmp = path.with_name(path.name + ".tmp")
    with open(tmp, "w", encoding="utf-8", newline="") as f:
        f.write(text)
    shutil.copymode(path, tmp)
    os.replace(tmp, path)


def main():
    undo = "--undo" in sys.argv
    folders = extensions()
    if not folders:
        sys.exit("Claude Code extension not found")
    for folder in folders:
        for target, source in PARTS.items():
            path = folder / target
            with open(path, encoding="utf-8", newline="") as f:
                code = OURS.sub("", f.read(), count=1)
            if not undo:
                code = START + (HERE / source).read_text(encoding="utf-8") + END + code
            write(path, code)
        print("removed from" if undo else "installed in", folder)
    print("Now reload the VS Code window.")


if __name__ == "__main__":
    main()
