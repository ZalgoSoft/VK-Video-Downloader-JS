(function() {
    'use strict';
    // ---------------------------------------------------------------------
    // VkVideoLinkCollector (unchanged core, exported singleton)
    // ---------------------------------------------------------------------
    const VkVideoLinkCollector = {
        _links: new Set(),
        _listeners: new Set(),
        _running: false,
        _patched: false,
        _debug: true,
        _originals: {},
        get links() {
            return Array.from(this._links);
        },
        get isRunning() {
            return this._running;
        },
        get debug() {
            return this._debug;
        },
        set debug(v) {
            this._debug = !!v;
        },
        _log(method, message) {
            if (!this._debug) return;
            console.log(`[VkVideoLinkCollector.${method}] ${message}`);
        },
        onNewLink(cb) {
            if (typeof cb !== 'function') return () => {};
            this._listeners.add(cb);
            this._log('onNewLink', `listener subscribed (total: ${this._listeners.size})`);
            return () => this.offNewLink(cb);
        },
        offNewLink(cb) {
            if (this._listeners.delete(cb)) {
                this._log('offNewLink', `listener unsubscribed (total: ${this._listeners.size})`);
            }
        },
        clear() {
            const n = this._links.size;
            this._links.clear();
            this._log('clear', `cleared ${n} link(s)`);
        },
        _emit(link) {
            this._listeners.forEach((cb) => {
                try {
                    cb(link);
                } catch (e) {
                    console.warn('[VkVideoLinkCollector._emit] listener error:', e);
                }
            });
        },
        _isVkVideoUrl(url) {
            return typeof url === 'string' && (url.includes('vkvd') && url.includes('okcdn.ru') || url.includes('vkuser.net'));
        },
        _isM4s(url) {
            return url.endsWith('m4s');
        },
        _modifyUrl(url) {
            try {
                const qi = url.indexOf('?');
                if (qi === -1) return url;
                const hashIdx = url.indexOf('#', qi);
                const base = url.slice(0, qi);
                const query = hashIdx === -1 ? url.slice(qi + 1) : url.slice(qi + 1, hashIdx);
                const hash = hashIdx === -1 ? '' : url.slice(hashIdx);
                const out = query.split('&').map((pair) => {
                    const eq = pair.indexOf('=');
                    if (eq === -1) return pair;
                    const key = pair.slice(0, eq);
                    const val = pair.slice(eq + 1);
                    if (key === 'bytes') return key + '=0-99999999999';
                    if (key === 'ct') return key + '=0';
                    return pair;
                }).join('&');
                return base + '?' + out + hash;
            } catch (e) {
                return url;
            }
        },
        _handleUrl(url) {
            if (!this._running) return url;
            if (!this._isVkVideoUrl(url)) return url;
            if (this._isM4s(url)) {
                this._log('_handleUrl', `skipped m4s: ${url}`);
                return url;
            }
            const modified = this._modifyUrl(url);
            if (this._links.has(modified)) {
                this._log('_handleUrl', `duplicate skipped: ${modified}`);
                return modified;
            }
            this._links.add(modified);
            this._log('_handleUrl', `new link: ${modified}`);
            this._emit(modified);
            return modified;
        },
        start(options) {
            const opts = options || {};
            if (this._running) {
                this._log('start', 'already running, ignored');
                return;
            }
            if (this._listeners.size > 0 && this._patched) {
                this._log('start', 'already started with listeners, ignored');
                return;
            }
            if (typeof opts.debug === 'boolean') this._debug = opts.debug;
            this._running = true;
            this._patch();
            this._log('start', `started (listeners: ${this._listeners.size})`);
        },
        stop(options) {
            const opts = options || {};
            if (!this._running) {
                this._log('stop', 'not running, ignored');
                return;
            }
            this._running = false;
            this._unpatch();
            if (opts.clear) this.clear();
            this._log('stop', `stopped (links kept: ${this._links.size})`);
        },
        _patch() {
            if (this._patched) return;
            this._patched = true;
            const self = this;
            const o = this._originals;
            o.fetch = window.fetch;
            window.fetch = function(...args) {
                if (self._running) {
                    let url = args[0];
                    if (typeof url === 'string') {
                        args[0] = self._handleUrl(url);
                    } else if (url instanceof Request && self._isVkVideoUrl(url.url)) {
                        const modified = self._handleUrl(url.url);
                        if (modified !== url.url) args[0] = new Request(modified, url);
                    }
                }
                return o.fetch.apply(this, args);
            };
            o.xhrOpen = XMLHttpRequest.prototype.open;
            XMLHttpRequest.prototype.open = function(method, url, ...rest) {
                if (self._running && typeof url === 'string') url = self._handleUrl(url);
                return o.xhrOpen.call(this, method, url, ...rest);
            };
            o.createElement = document.createElement;
            document.createElement = function(tagName) {
                const el = o.createElement.call(this, tagName);
                const lower = String(tagName).toLowerCase();
                if (lower === 'video' || lower === 'source') {
                    const origSetAttribute = el.setAttribute;
                    el.setAttribute = function(name, value) {
                        if (self._running && name === 'src' && typeof value === 'string') {
                            value = self._handleUrl(value);
                        }
                        return origSetAttribute.call(this, name, value);
                    };
                }
                return el;
            };
            if (window.PerformanceObserver) {
                o.observer = new PerformanceObserver((list) => {
                    list.getEntries().forEach((entry) => {
                        if (self._running && entry.name && self._isVkVideoUrl(entry.name)) {
                            self._handleUrl(entry.name);
                        }
                    });
                });
                o.observer.observe({
                    entryTypes: ['resource']
                });
            }
            this._log('_patch', 'network hooks installed');
        },
        _unpatch() {
            if (!this._patched) return;
            const o = this._originals;
            if (o.fetch) window.fetch = o.fetch;
            if (o.xhrOpen) XMLHttpRequest.prototype.open = o.xhrOpen;
            if (o.createElement) document.createElement = o.createElement;
            if (o.observer) o.observer.disconnect();
            this._patched = false;
            this._log('_unpatch', 'network hooks removed');
        }
    };
    // ---------------------------------------------------------------------
    // VkLinkCatcherUI
    // ---------------------------------------------------------------------
    const VkLinkCatcherUI = {
        _root: null,
        _listEl: null,
        _countEl: null,
        _statusEl: null,
        _toastEl: null,
        _toastTimer: null,
        _unsubscribe: null,
        _collector: VkVideoLinkCollector,
        mount() {
            if (this._root) return;
            const self = this;
            const style = document.createElement('style');
            style.id = 'vkc-style';
            style.textContent = ['#vkc-root{inset:20px 20px auto auto;position:fixed;width:360px;min-width:260px;min-height:200px;height:420px;max-height:90vh;background:#111;color:#eee;border:1px solid #333;border-radius:8px;z-index:999999;display:flex;flex-direction:column;resize:both;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,.5);font:12px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}', '#vkc-list{flex:1;overflow:scroll;border-top:1px solid #333;padding-top:6px;display:flex;flex-direction:column;gap:2px;min-height:60px}', '#vkc-list a{flex:1;color:#4CAF50;text-decoration:none;overflow:visible;white-space:nowrap;direction:ltr}', '#vkc-list button{position:sticky;right:0;background:#333;color:#fff;border:0;border-radius:4px;cursor:pointer;padding:1px 6px}', '#vkc-root{position:fixed;top:20px;right:20px;width:360px;min-width:260px;min-height:200px;height:420px;max-height:90vh;background:#111;color:#eee;border:1px solid #333;border-radius:8px;z-index:999999;display:flex;flex-direction:column;resize:both;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,.5);font:12px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}', '#vkc-title{display:flex;align-items:center;gap:8px;padding:6px 10px;background:#1c1c1c;border-bottom:1px solid #333;cursor:move;user-select:none;border-radius:8px 8px 0 0}', '#vkc-title b{color:#4CAF50;flex:1}', '#vkc-status{font-weight:bold}', '#vkc-body{padding:8px 10px;display:flex;flex-direction:column;gap:6px;overflow:hidden;flex:1}', '#vkc-body .row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}', '#vkc-body button{flex:1;min-width:60px;background:#333;color:#eee;border:0;padding:5px 8px;border-radius:4px;cursor:pointer;font:inherit}', '#vkc-body button.primary{background:#4CAF50;color:#fff}', '#vkc-body button.danger{background:#f44336;color:#fff}', '#vkc-body button.info{background:#2196F3;color:#fff}', '#vkc-list .item{display:flex;align-items:center;gap:6px;min-width:0}', '#vkc-hint{color:#888;font-size:11px;border-top:1px dashed #333;padding-top:6px}', '#vkc-hint code{color:#FF9800}'].join('\n');
            document.head.appendChild(style);
            const root = document.createElement('div');
            root.id = 'vkc-root';
            root.innerHTML = `
                <div id="vkc-title"><b>VK Catcher</b><span id="vkc-status">stopped</span></div>
                <div id="vkc-body">
                    <div class="row">
                        <button class="primary" data-act="start">Start</button>
                        <button class="danger" data-act="stop">Stop</button>
                        <button class="info" data-act="get">Get list</button>
                        <button data-act="clear">Clear list</button>
                    </div>
                    <div class="row">
                        <label style="display:flex;align-items:center;gap:6px;cursor:pointer"><input type="checkbox" id="vkc-debug"> debug</label>
                        <span style="margin-left:auto">Links: <span id="vkc-count">0</span></span>
                    </div>
                    <div id="vkc-list"></div>
                    <div id="vkc-hint">Play in external player: set User-Agent containing <code>Gecko/20100101</code> (Firefox-compatible).</div>
                </div>
            `;
            document.body.appendChild(root);
            this._root = root;
            this._listEl = root.querySelector('#vkc-list');
            this._countEl = root.querySelector('#vkc-count');
            this._statusEl = root.querySelector('#vkc-status');
            root.querySelector('[data-act="start"]').addEventListener('click', () => self.start());
            root.querySelector('[data-act="stop"]').addEventListener('click', () => self.stop());
            root.querySelector('[data-act="get"]').addEventListener('click', () => {
                const links = self._collector.links;
                console.log('[VkLinkCatcherUI.get] links:', links);
                self._showToast(`Got ${links.length} link(s), see console`);
            });
            root.querySelector('[data-act="clear"]').addEventListener('click', () => self.clear());
            const debugCb = root.querySelector('#vkc-debug');
            debugCb.checked = self._collector.debug;
            debugCb.addEventListener('change', (e) => {
                self._collector.debug = e.target.checked;
                console.log('[VkLinkCatcherUI.debug] set: ', e.target.checked);
            });
            this._makeDraggable(root, root.querySelector('#vkc-title'));
        },
        _makeDraggable(root, handle) {
            let sx = 0,
                sy = 0,
                ox = 0,
                oy = 0,
                dragging = false;
            handle.addEventListener('mousedown', (e) => {
                if (e.target.closest('button,input,label,span')) return;
                dragging = true;
                sx = e.clientX;
                sy = e.clientY;
                const r = root.getBoundingClientRect();
                ox = r.left;
                oy = r.top;
                e.preventDefault();
            });
            window.addEventListener('mousemove', (e) => {
                if (!dragging) return;
                root.style.left = (ox + e.clientX - sx) + 'px';
                root.style.top = (oy + e.clientY - sy) + 'px';
                root.style.right = 'auto';
                root.style.bottom = 'auto';
            });
            window.addEventListener('mouseup', () => {
                dragging = false;
            });
        },
        start() {
            const self = this;
            this._collector.start();
            if (!this._unsubscribe) {
                this._unsubscribe = this._collector.onNewLink((link) => self._onNewLink(link));
            }
            this._renderStatus();
        },
        stop() {
            this._collector.stop({
                clear: false
            });
            if (this._unsubscribe) {
                this._unsubscribe();
                this._unsubscribe = null;
            }
            this._renderStatus();
        },
        clear() {
            this._collector.clear();
            this._listEl.innerHTML = '';
            this._renderStatus();
            this._showToast('List cleared');
        },
        _renderStatus() {
            if (!this._statusEl) return;
            const running = this._collector.isRunning;
            this._statusEl.textContent = running ? 'running' : 'stopped';
            this._statusEl.style.color = running ? '#4CAF50' : '#f44336';
            this._countEl.textContent = this._collector.links.length;
            const cb = this._root && this._root.querySelector('#vkc-debug');
            if (cb && cb.checked !== this._collector.debug) cb.checked = this._collector.debug;
        },
        _onNewLink(link) {
            this._appendLink(link);
            this._renderStatus();
            this._showToast(`New: ${link.slice(0, 40)}…`);
        },
        _appendLink(link) {
            const item = document.createElement('div');
            item.className = 'item';
            const a = document.createElement('a');
            a.href = link;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            a.textContent = link;
            a.title = link;
            const copy = document.createElement('button');
            copy.textContent = '📋';
            copy.title = 'Copy';
            copy.addEventListener('click', () => this._copy(link));
            item.appendChild(a);
            item.appendChild(copy);
            this._listEl.appendChild(item);
        },
        _copy(text) {
            const done = () => this._showToast('Copied');
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(text).then(done).catch(() => this._fallbackCopy(text, done));
            } else {
                this._fallbackCopy(text, done);
            }
        },
        _fallbackCopy(text, done) {
            const ta = document.createElement('textarea');
            ta.value = text;
            document.body.appendChild(ta);
            ta.select();
            try {
                document.execCommand('copy');
            } catch (e) {}
            ta.remove();
            done();
        },
        _showToast(message) {
            if (!this._toastEl) {
                const t = document.createElement('div');
                t.style.cssText = 'position:fixed;bottom:20px;right:20px;background:rgba(0,0,0,.9);color:#fff;padding:10px 16px;border-radius:6px;z-index:1000000;font:12px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;border-left:4px solid #4CAF50;max-width:360px;box-shadow:0 4px 12px rgba(0,0,0,.3)';
                document.body.appendChild(t);
                this._toastEl = t;
            }
            const line = document.createElement('div');
            line.textContent = message;
            this._toastEl.appendChild(line);
            if (this._toastTimer) clearTimeout(this._toastTimer);
            this._toastTimer = setTimeout(() => this._hideToast(), 4000);
        },
        _hideToast() {
            if (this._toastEl) {
                this._toastEl.remove();
                this._toastEl = null;
            }
            this._toastTimer = null;
        }
    };
    // ---------------------------------------------------------------------
    // Bootstrap
    // ---------------------------------------------------------------------
    window.VkVideoLinkCollector = VkVideoLinkCollector;
    window.VkLinkCatcherUI = VkLinkCatcherUI;
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => VkLinkCatcherUI.mount());
    } else {
        VkLinkCatcherUI.mount();
    }
    console.log('[VK Catcher] ready. Use VkLinkCatcherUI.start() / .stop().');
})();