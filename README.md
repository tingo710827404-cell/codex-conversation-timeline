# Codex Conversation Timeline

Lightweight Windows launcher and standalone userscript for the Codex++ conversation Timeline feature.

It only adds one feature: a right-side timeline of user prompts inside Codex/ChatGPT-style conversations. Hover a marker to preview the prompt, click it to jump back to that user message, and the target message is highlighted briefly.

## Features

- Right-side marker rail for user prompts
- Tooltip preview for each prompt
- Smooth jump and brief highlight on click
- Auto-refresh when conversation DOM changes
- Lightweight Windows launcher for Codex App
- Optional userscript or unpacked Chrome extension usage

## Windows Desktop Launcher

Requirements:

- Windows
- Node.js 24+ or another Node version with global `WebSocket`
- OpenAI Codex desktop app installed

Run:

```powershell
powershell -NoProfile -File .\Create-DesktopShortcut.ps1
```

This creates a desktop shortcut named `Codex Timeline`. The shortcut points to `Run-CodexTimeline.cmd`, starts or wakes Codex with a local DevTools port, and injects only the Timeline script.

If Codex is already open without the debug port, Electron may reuse the existing instance and ignore launch arguments. Fully quit Codex, then open `Codex Timeline` again.

Logs are written to:

```text
logs\launcher.log
```

Optional environment variables:

- `CODEX_TIMELINE_CODEX_EXE`: explicit path to `Codex.exe`
- `CODEX_TIMELINE_NODE`: explicit path to `node.exe`
- `CODEX_TIMELINE_DEBUG_PORT`: DevTools port, defaults to `9229`

## Userscript

Install Tampermonkey or Violentmonkey, create a new userscript, paste `codex-conversation-timeline.user.js`, save, and reload the target page.

## Chrome Unpacked Extension

Open `chrome://extensions`, enable Developer mode, choose `Load unpacked`, and select this folder. The included `manifest.json` loads the same userscript file.

## Runtime Console Controls

On the target page:

```js
CodexConversationTimeline.disable()
CodexConversationTimeline.enable()
CodexConversationTimeline.refresh()
CodexConversationTimeline.questions()
```

## Attribution

Timeline DOM behavior is adapted from the MIT-licensed Codex++ project by BigPizzaV3:

https://github.com/BigPizzaV3/CodexPlusPlus

This repository is a small standalone extraction and does not include the rest of Codex++.
