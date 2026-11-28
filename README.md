# VK Video Link Catcher

Console/Userscript tool for intercepting VK video fragment URLs, rewriting range parameters (`bytes`, `ct`), and collecting unique playable links. Ships with a draggable/resizable UI panel and toast notifications.

## What it does

- Hooks `fetch`, `XMLHttpRequest.prototype.open`, `document.createElement` (for `<video>`/`<source>`) and `PerformanceObserver`.
- Detects VK video URLs (`vkvd`+`okcdn.ru` or `vkuser.net`).
- Rewrites `bytes=0-99999999999` and `ct=0` **in-place** without re-serializing the query (preserves `;`, `,`, and other raw characters).
- Drops `m4s` fragments.
- Keeps a unique set of modified links (dedupe by modified URL).
- Exposes a singleton collector + a UI panel.

> If you play captured links in an external player, set a Firefox-compatible User-Agent containing `Gecko/20100101`.

## Screenshot

![screenshotv2](v2.png "screenshotv2")

## Usage

Run the IIFE in the page console (or as a userscript). The panel mounts automatically:

```js
VkLinkCatcherUI.start();   // start capture (patches network hooks)
VkLinkCatcherUI.stop();    // stop capture, unsubscribe UI listener
VkLinkCatcherUI.clear();   // clear collector + UI list
```

Panel controls: **Start**, **Stop**, **Get list** (logs to console), **Clear list**, **debug** checkbox. Drag by the title bar, resize from the corner.

# Important:
UserAgent must be set as Gecko compartible
* as argument to stream :http-user-agent='Gecko/20100101'
* xspf file: `<vlc:option>http-user-agent='Gecko/20100101'</vlc:option>`
* --http-user-agent='Gecko/20100101'

---

## `VkVideoLinkCollector`

Singleton on `window.VkVideoLinkCollector`. Holds all captured links and the list of subscribers.

### Properties

| Property | Type | Description |
|---|---|---|
| `links` | `string[]` (getter) | Copy of captured unique modified URLs. |
| `isRunning` | `boolean` (getter) | Whether capture hooks are active. |
| `debug` | `boolean` (getter/setter) | Enables `[VkVideoLinkCollector.<method>]` console logs. |

### Methods

| Method | Returns | Description |
|---|---|---|
| `start(options?)` | `void` | Installs network hooks. No-op if already running or already started with listeners. `options.debug?: boolean` overrides the debug flag. |
| `stop(options?)` | `void` | Removes hooks. `options.clear?: boolean` (default `false`) also clears the link set. |
| `onNewLink(cb)` | `() => void` | Subscribes to new-link events. Returns an unsubscribe function. Safe before `start`. |
| `offNewLink(cb)` | `void` | Removes a subscriber. |
| `clear()` | `void` | Clears captured links. Safe while stopped. |

### Events

`onNewLink(cb)` — `cb(link: string)` is called once per newly captured (and modified) URL. Listener errors are caught and logged, they do not break the collector.

### Example

```js
VkVideoLinkCollector.debug = true;
const off = VkVideoLinkCollector.onNewLink((link) => console.log('got', link));
VkVideoLinkCollector.start();
// ...
console.log(VkVideoLinkCollector.links);
VkVideoLinkCollector.stop({ clear: false });
off();
```

---

## `VkLinkCatcherUI`

Singleton on `window.VkLinkCatcherUI`. Owns the DOM panel, the toast stack, and the subscription to the collector.

### Methods

| Method | Description |
|---|---|
| `mount()` | Creates the panel and injects styles. Idempotent. Called automatically on `DOMContentLoaded`. |
| `start()` | Starts the collector and subscribes the UI to `onNewLink`. |
| `stop()` | Stops the collector and unsubscribes the UI listener. |
| `clear()` | Clears the collector and the UI list. |

### Behavior

- Each new link appends a row: `<a target="_blank">` + copy button (clipboard API with `execCommand` fallback).
- A toast appears bottom-right; while visible, new messages append as lines and the timer is extended.
- Status line shows `running` / `stopped` and the current link count.
- The `debug` checkbox is two-way synced with `VkVideoLinkCollector.debug` (read on mount/render, written on change).

---

## Notes

- The collector is a singleton per document; keep no reference to it, only to your `unsubscribe` callback.
- `start()` is guarded against double invocation via `isRunning` and listener presence.
- `m4s` fragments are filtered before modification.
- Query rewriting is string-based — no `new URL().toString()` round-trip, so reserved characters are preserved.

## Vesion 1 looks like

![screenshot](screen.png "screenshot")
