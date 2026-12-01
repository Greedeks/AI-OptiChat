<div align="center">
  <img src="https://github.com/Greedeks/AI-OptiChat/blob/main/Preview.png" alt="AI OptiChat Preview">

# AI OptiChat

Lightweight userscript for eliminating UI lag, 2–3 FPS typing delays, and scroll stutters in long AI chat sessions.

`Google AI Studio` `Gemini` `ChatGPT` `Claude` `DeepSeek` `Kimi`

<a href="https://github.com/Greedeks/AI-OptiChat/releases/latest">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/github/Greedeks/AI-OptiChat/release.svg?variant=outline&color=A29BFE&gradient=A29BFE&mode=dark">
    <img alt="Release" src="https://shieldcn.dev/github/Greedeks/AI-OptiChat/release.svg?variant=outline&color=A29BFE&gradient=A29BFE&mode=light">
  </picture>
</a>
<a href="https://github.com/Greedeks/AI-OptiChat/blob/main/LICENSE">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/github/Greedeks/AI-OptiChat/license.svg?variant=outline&theme=purple&color=A29BFE&mode=dark">
    <img alt="License" src="https://shieldcn.dev/github/Greedeks/AI-OptiChat/license.svg?variant=outline&theme=purple&color=A29BFE&mode=light">
  </picture>
</a>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/badge/Type-Userscript-A29BFE.svg?variant=outline&theme=purple&color=A29BFE&mode=dark">
  <img alt="Type" src="https://shieldcn.dev/badge/Type-Userscript-A29BFE.svg?variant=outline&theme=purple&color=A29BFE&mode=light">
</picture>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/badge/Multi%20Language-22c55e.svg?variant=outline&color=A29BFE&gradient=A29BFE&mode=dark">
  <img alt="Multi Language" src="https://shieldcn.dev/badge/Multi%20Language-22c55e.svg?variant=outline&color=A29BFE&gradient=A29BFE&mode=light">
</picture>

</div>

---

## What it does

Long AI conversations pile up thousands of DOM nodes, huge syntax-highlighted code blocks, Markdown tables, shadows, and blur layers. Eventually, scrolling starts stuttering, the browser tab burns CPU/GPU, and typing in a long thread (especially on **Google AI Studio** or **Gemini**) drops to **2–3 FPS** — letters appear seconds after you press the keys.

**AI OptiChat** removes these bottlenecks in real time without breaking chat buttons, message collapsing, or page layout.

## Installation

1. Install a userscript manager such as [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/).
2. Click to install: **[Install AI OptiChat](https://github.com/Greedeks/AI-OptiChat/releases/latest/download/AI-OptiChat.user.js)**

Updates are delivered automatically from GitHub Releases.

## Features

Settings are split into **per-site** options (saved independently for each domain) and **global** options (synced across all sites and open tabs).

### Per-Site Settings
- **Skip off-screen messages** – When a long chat freezes or jerks while scrolling, the browser is still recalculating layout for hundreds of old messages far above the screen. This applies `content-visibility: auto` to distant turns so the browser skips rendering them until you scroll back.
- **Pre-render nearby turns** – Prevents sudden scroll jumps and broken interactive buttons when off-screen skipping is active. Uses an `IntersectionObserver` with a `1600px` margin around your viewport to prepare adjacent messages before they enter the screen.
- **Optimize code & tables** – Massive AI responses packed with code blocks and large Markdown tables slow down rendering even in smaller threads. Defers layout and painting for `<pre>` and `<table>` blocks outside the visible area.
- **Smooth typing** – Fixes the **2–3 FPS typing lag** in huge chats, where every single keystroke triggers a heavy page re-render and characters appear with a painful delay. Intercepts and batches rapid `<textarea>` input events (~`240ms`), letting you type smoothly at full speed while updating the page once you pause or hit Enter.
- **Disable spellcheck** – Sets `spellcheck="false"` on chat inputs so the browser stops running live spellchecking and underline recalculations on long prompts.

### Global Settings
- **Remove background blur** – Disables expensive `backdrop-filter` blur on floating panels and overlays outside messages, cutting GPU load on integrated graphics and high-DPI displays.
- **Disable animations** – Reduces decorative CSS transitions and animations inside messages to `0.001ms` so elements respond immediately without breaking collapse/expand behavior.
- **Remove shadows** – Strips `box-shadow` and `text-shadow` from message cards, making scrolling lighter without affecting buttons or layout.
- **Compact long code** – Caps tall `<pre>` code blocks at `460px` with an internal scrollbar so huge code outputs don't stretch the thread or cause massive layout shifts.
- **Lazy-load images** – Marks images in older messages with `loading="lazy"` and `decoding="async"` so off-screen pictures are only loaded and decoded when you scroll near them.

### Widget & Automation
- **Auto-activate threshold** – Keep optimizations always on (`0`), or set a message threshold (`1–1000`) so short chats stay untouched and optimizations engage automatically only when a conversation grows large.
- **Floating widget** – Compact control pill that can be collapsed into **Mini mode** (a subtle dot), **Unlocked** to drag anywhere on screen, or **Disabled** completely for a specific site.
- **Multi-language & Cross-tab sync** – Automatically matches your browser language (with instant manual switching in the header) and syncs global settings across all open tabs.


</br>

## Contact

<img src="https://avatars.githubusercontent.com/u/82948926?s=400&u=66ddd72b29af1ac8b262281b183da6d191c5a71d&v=4" width="100px;"/>

[![github](https://shieldcn.dev/badge/github-gray.svg?logo=ri%3AFaGithub)](https://github.com/Greedeks)
[![telegram](https://shieldcn.dev/badge/telegram-1DA1F2.svg?logo=ri%3AFaTelegram)](https://t.me/Greedeks)
[![steam](https://shieldcn.dev/badge/steam-042430.svg?logo=ri%3AFaSteam)](https://steamcommunity.com/id/greedeks/)