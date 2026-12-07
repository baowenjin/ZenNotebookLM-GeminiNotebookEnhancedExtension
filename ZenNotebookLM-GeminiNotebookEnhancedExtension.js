// ==UserScript==
// @name         Gemini Notebook 无感增强套件 (禁跳底+排队+简悦风排版)
// @namespace    http://tampermonkey.net/
// @version      4.3
// @description  右下角极简双入口 + 点击引用自动放行滚动 + 原生输入框寄生排队 + 简悦风宽屏/字号/行距/字体/护眼底色
// @match        https://notebooklm.google.com/*
// @match        https://notebook.google.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

(function() {
    'use strict';

    // ==================== 0. 配置与状态 ====================
    const CFG_KEY = 'gn_enhance_cfg_v4';
    const QUEUE_KEY = 'gn_enhance_queue_v4';

    const DEFAULT_CFG = {
        scrollLock: true,
        wide: true,
        widthPct: 86,          // 版心宽度 55 ~ 100 (%)
        fontSize: 17,          // 正文字号 13 ~ 26 (px)
        lineSpacing: 'normal', // compact | normal | loose
        fontFamily: 'sans',    // sans | serif
        paperTheme: 'auto'     // auto | warm | green | gray | dark
    };

    let cfg = Object.assign({}, DEFAULT_CFG);
    try {
        const savedCfg = localStorage.getItem(CFG_KEY);
        if (savedCfg) cfg = Object.assign(cfg, JSON.parse(savedCfg));
    } catch (_) {}

    let queue = [];
    try {
        const savedQ = localStorage.getItem(QUEUE_KEY);
        if (savedQ) queue = JSON.parse(savedQ);
    } catch (_) {}

    const saveCfg = () => { try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch (_) {} };
    const saveQueue = () => { try { localStorage.setItem(QUEUE_KEY, JSON.stringify(queue)); } catch (_) {} };

    let tempUnlockUntil = 0;
    let isSettingsOpen = false;
    let isDrawerOpen = false;
    let isAutoRunning = false;
    let inFlight = false;
    let currentQuestion = '';
    let sentAt = 0;
    let lastChatMutationAt = 0;
    let sawNewChatMutation = false;
    let sendAttemptLock = false;
    let diagHint = '';

    const isOurUI = (node) => {
        if (!node || !(node instanceof Element)) return false;
        return Boolean(
            node.closest('#gn-corner-pill') ||
            node.closest('#gn-settings-popover') ||
            node.closest('#gn-queue-dock')
        );
    };

    const isVisible = (node) => {
        if (!node) return false;
        const r = node.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
    };

    // ==================== 1. 无感防跳底（点击引用角标自动临时放行） ====================
    const isScrollLocked = () => cfg.scrollLock && Date.now() > tempUnlockUntil;

    for (const method of ['scrollIntoView', 'scrollIntoViewIfNeeded', 'scrollTo', 'scroll', 'scrollBy']) {
        const orig = Element.prototype[method];
        if (typeof orig === 'function') {
            Element.prototype[method] = function(...args) {
                if (isScrollLocked()) return;
                return orig.apply(this, args);
            };
        }
    }

    for (const method of ['scrollTo', 'scroll', 'scrollBy']) {
        const orig = window[method];
        if (typeof orig === 'function') {
            window[method] = function(...args) {
                if (isScrollLocked()) return;
                return orig.apply(this, args);
            };
        }
    }

    const scrollTopDesc = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
    if (scrollTopDesc && scrollTopDesc.set) {
        Object.defineProperty(Element.prototype, 'scrollTop', {
            get: function() { return scrollTopDesc.get.call(this); },
            set: function(val) {
                if (isScrollLocked()) return;
                scrollTopDesc.set.call(this, val);
            },
            configurable: true
        });
    }

    const origFocus = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function(options) {
        if (isScrollLocked()) {
            const nextOpts = (options && typeof options === 'object')
                ? Object.assign({}, options, { preventScroll: true })
                : { preventScroll: true };
            return origFocus.call(this, nextOpts);
        }
        return origFocus.apply(this, arguments);
    };

    document.addEventListener('mousedown', (e) => {
        if (!cfg.scrollLock) return;
        const target = e.target instanceof Element ? e.target : null;
        if (!target || isOurUI(target)) return;

        const clickable = target.closest('button, a, [role="button"], [role="link"], span');
        if (!clickable) return;

        const meta = (clickable.getAttribute('aria-label') || '') + ' ' + (clickable.className || '');
        const txt = (clickable.textContent || '').trim();
        const isCitation = (/^\d{1,3}$/.test(txt) && clickable.closest('.gn-chat-col')) ||
            /citation|source|reference|arrow_downward|south|引用|来源|底部|向下/i.test(meta);

        if (isCitation) {
            tempUnlockUntil = Date.now() + 900;
        }
    }, true);

    // ==================== 2. 简悦风阅读排版引擎 ====================
    const PAPER_THEMES = {
        auto:  { label: '原生', swatch: '#ffffff', bg: null, surface: null, text: null, sub: null, border: null },
        warm:  { label: '暖纸', swatch: '#f6f1e7', bg: '#f6f1e7', surface: '#ece5d6', text: '#2b2620', sub: '#6b6257', border: '#dfd7c5' },
        green: { label: '护眼', swatch: '#ebf3eb', bg: '#ebf3eb', surface: '#dfeadf', text: '#1d2b1f', sub: '#516354', border: '#ceddce' },
        gray:  { label: '柔灰', swatch: '#f1f3f5', bg: '#f1f3f5', surface: '#e4e7eb', text: '#222428', sub: '#5c6066', border: '#d8dce2' },
        dark:  { label: '夜读', swatch: '#1c1d1f', bg: '#1c1d1f', surface: '#282a2e', text: '#d8dadf', sub: '#9aa0a6', border: '#383a3f' }
    };

    const LINE_SPACINGS = {
        compact: { label: '紧凑', lh: 1.52, pGap: '0.55em' },
        normal:  { label: '标准', lh: 1.72, pGap: '0.85em' },
        loose:   { label: '宽松', lh: 1.96, pGap: '1.15em' }
    };

    const FONT_FAMILIES = {
        sans:  { label: '默认黑体', css: '' },
        serif: { label: '书卷宋体', css: '"Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", "SimSun", Georgia, serif' }
    };

    const findChatColumn = () => {
        const explicit = document.querySelector('chat-panel, .chat-panel');
        if (explicit) return explicit;
        const inputEl = findNativeInput();
        if (!inputEl) return null;

        let cur = inputEl.parentElement;
        let best = null;
        while (cur && cur !== document.body) {
            const rect = cur.getBoundingClientRect();
            if (rect.top >= 30 && rect.height > 300 && rect.width > 250) {
                const parent = cur.parentElement;
                if (parent) {
                    const siblings = Array.from(parent.children).filter(
                        c => c !== cur && c.getBoundingClientRect().height > 300
                    );
                    if (siblings.length > 0) return cur;
                }
                best = cur;
            }
            cur = cur.parentElement;
        }
        return best;
    };

    const syncStyles = () => {
        let style = document.getElementById('gn-enhance-style');
        if (!style && (document.head || document.documentElement)) {
            style = document.createElement('style');
            style.id = 'gn-enhance-style';
            (document.head || document.documentElement).appendChild(style);
        }
        if (!style) return;

        const sp = LINE_SPACINGS[cfg.lineSpacing] || LINE_SPACINGS.normal;
        const ff = FONT_FAMILIES[cfg.fontFamily] || FONT_FAMILIES.sans;
        const pt = PAPER_THEMES[cfg.paperTheme] || PAPER_THEMES.auto;

        const anchorCss = cfg.scrollLock ? '* { overflow-anchor: none !important; }' : '';

        const fontFamilyRule = ff.css ? `font-family: ${ff.css} !important;` : '';
        const typoCss = `
            .gn-chat-col {
                --gn-fs: ${cfg.fontSize}px;
                --gn-lh: ${sp.lh};
            }
            .gn-chat-col p,
            .gn-chat-col li,
            .gn-chat-col blockquote,
            .gn-chat-col td,
            .gn-chat-col th,
            .gn-chat-col .message-text-content,
            .gn-chat-col labs-tailwind-doc-viewer,
            .gn-chat-col textarea.query-box-input,
            .gn-chat-col [role="textbox"] {
                font-size: var(--gn-fs) !important;
                line-height: var(--gn-lh) !important;
                ${fontFamilyRule}
            }
            .gn-chat-col p,
            .gn-chat-col li {
                margin-bottom: ${sp.pGap} !important;
            }
            .gn-chat-col h1, .gn-chat-col h2, .gn-chat-col h3 {
                ${fontFamilyRule}
            }
            .gn-chat-col h1 { font-size: calc(var(--gn-fs) * 1.38) !important; line-height: 1.4 !important; }
            .gn-chat-col h2 { font-size: calc(var(--gn-fs) * 1.24) !important; line-height: 1.45 !important; }
            .gn-chat-col h3 { font-size: calc(var(--gn-fs) * 1.12) !important; line-height: 1.5 !important; }
            .gn-chat-col pre, .gn-chat-col code {
                font-size: calc(var(--gn-fs) * 0.9) !important;
                line-height: 1.55 !important;
            }
            .gn-chat-col button,
            .gn-chat-col button *,
            .gn-chat-col [role="button"],
            .gn-chat-col [role="button"] *,
            .gn-chat-col .citation-marker {
                font-size: revert !important;
                line-height: normal !important;
            }
        `;

        const paperCss = pt.bg ? `
            .gn-chat-col,
            .gn-chat-col .chat-panel-content,
            .gn-chat-col .messages-container,
            .gn-chat-col .chat-messages {
                background-color: ${pt.bg} !important;
            }
            .gn-chat-col p,
            .gn-chat-col li,
            .gn-chat-col h1,
            .gn-chat-col h2,
            .gn-chat-col h3,
            .gn-chat-col blockquote,
            .gn-chat-col td,
            .gn-chat-col th,
            .gn-chat-col strong,
            .gn-chat-col .message-text-content,
            .gn-chat-col labs-tailwind-doc-viewer {
                color: ${pt.text} !important;
            }
            .gn-chat-col .to-user-container,
            .gn-chat-col .message-content {
                background-color: transparent !important;
            }
            .gn-chat-col textarea.query-box-input,
            .gn-chat-col [role="textbox"] {
                color: ${pt.text} !important;
            }
            ${cfg.paperTheme === 'dark' ? `
                .gn-chat-col .query-box,
                .gn-chat-col .omnibar-container,
                .gn-chat-col form {
                    background-color: ${pt.surface} !important;
                    border-color: ${pt.border} !important;
                }
                .gn-chat-col button {
                    color: ${pt.text} !important;
                }
            ` : ''}
        ` : '';

        style.textContent = anchorCss + typoCss + paperCss;
    };

    let chatResizeObs = null;
    let lastObservedChatEl = null;

    const applyLayoutScan = () => {
        syncStyles();
        const chatCol = findChatColumn();
        if (!chatCol) return;

        if (!chatCol.classList.contains('gn-chat-col')) {
            document.querySelectorAll('.gn-chat-col').forEach(n => n.classList.remove('gn-chat-col'));
            chatCol.classList.add('gn-chat-col');
        }

        if (typeof ResizeObserver !== 'undefined' && chatCol !== lastObservedChatEl) {
            if (chatResizeObs) chatResizeObs.disconnect();
            lastObservedChatEl = chatCol;
            chatResizeObs = new ResizeObserver(() => {
                if (cfg.wide) applyWidthOnly(chatCol);
            });
            chatResizeObs.observe(chatCol);
        }

        applyWidthOnly(chatCol);
    };

    const applyWidthOnly = (chatCol) => {
        if (!chatCol) return;
        const nodes = [chatCol, ...chatCol.querySelectorAll('div, section, article, form, mat-card, labs-tailwind-doc-viewer')];

        if (!cfg.wide) {
            document.querySelectorAll('[data-gn-widened="1"]').forEach(node => {
                node.style.removeProperty('max-width');
                node.style.removeProperty('margin-left');
                node.style.removeProperty('margin-right');
                delete node.dataset.gnWidened;
            });
            return;
        }

        // 用像素精准控制版心宽度，防止多层嵌套百分比连续缩水，并保证滚动条始终贴在最外侧
        const availableW = Math.max(420, chatCol.clientWidth - 28);
        const targetVal = cfg.widthPct >= 98
            ? '100%'
            : `${Math.max(400, Math.round(availableW * (cfg.widthPct / 100)))}px`;

        for (const node of nodes) {
            if (isOurUI(node)) continue;
            const cs = getComputedStyle(node);
            if (cs.alignSelf === 'flex-end') continue;

            const alreadyWidened = node.dataset.gnWidened === '1';
            const mw = cs.maxWidth;
            const px = (mw && mw.endsWith('px')) ? parseFloat(mw) : 0;

            if (alreadyWidened || (px >= 420 && px <= 1450)) {
                if (node === chatCol) {
                    // chatCol 本身保持撑满外层，避免把右侧滚动条往里挤
                    node.style.setProperty('max-width', '100%', 'important');
                } else {
                    node.dataset.gnWidened = '1';
                    node.style.setProperty('max-width', targetVal, 'important');
                    if (cfg.widthPct < 98) {
                        node.style.setProperty('margin-left', 'auto', 'important');
                        node.style.setProperty('margin-right', 'auto', 'important');
                    } else {
                        node.style.removeProperty('margin-left');
                        node.style.removeProperty('margin-right');
                    }
                }
            }
        }
    };

    // ==================== 3. 排队提问核心引擎 ====================
    const findNativeInput = () => {
        const selectors = [
            'textarea.query-box-input',
            '.query-box textarea',
            'chat-panel textarea',
            '[role="textbox"][contenteditable="true"]',
            'div[contenteditable="true"]',
            'main textarea',
            'textarea'
        ];
        const candidates = [];
        for (const sel of selectors) {
            for (const el of document.querySelectorAll(sel)) {
                if (el.id === 'gn-batch-input' || isOurUI(el) || !isVisible(el)) continue;
                const rect = el.getBoundingClientRect();
                if (rect.width > 150) candidates.push({ el, top: rect.top });
            }
        }
        if (!candidates.length) return null;
        candidates.sort((a, b) => b.top - a.top);
        return candidates[0].el;
    };

    const findComposerRoot = (inputEl) => {
        if (!inputEl) return null;
        let cur = inputEl.parentElement;
        let best = cur;
        while (cur && cur !== document.body) {
            const rect = cur.getBoundingClientRect();
            if (rect.height > 260 || rect.width > window.innerWidth * 0.92) break;
            if (rect.width >= 260 && cur.querySelectorAll('button').length >= 1) best = cur;
            cur = cur.parentElement;
        }
        return best;
    };

    const findSubmitButton = (composerRoot) => {
        if (!composerRoot) return null;
        const selectors = [
            'button.submit-button',
            'button[type="submit"]',
            'button[aria-label*="Submit" i]',
            'button[aria-label*="Send" i]',
            'button[aria-label*="Ask" i]',
            'button[aria-label*="提交"]',
            'button[aria-label*="发送"]',
            'button[aria-label*="提问"]',
            'button[aria-label*="询问"]'
        ];
        for (const sel of selectors) {
            const btn = composerRoot.querySelector(sel);
            if (btn && !isOurUI(btn) && isVisible(btn)) return btn;
        }
        const visibleBtns = Array.from(composerRoot.querySelectorAll('button'))
            .filter(b => !isOurUI(b) && isVisible(b));
        for (const b of visibleBtns) {
            if (/arrow_upward|send|north/i.test((b.textContent || '').trim())) return b;
        }
        if (visibleBtns.length > 0) {
            visibleBtns.sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right);
            return visibleBtns[0];
        }
        return null;
    };

    const getInputText = (el) => {
        if (!el) return '';
        return (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') ? el.value : (el.textContent || '');
    };

    const setNativeInputValue = (el, value) => {
        el.focus({ preventScroll: true });
        if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
            const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
            const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
            if (setter) setter.call(el, value);
            else el.value = value;
            try {
                el.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, data: value, inputType: 'insertText' }));
            } catch (_) {
                el.dispatchEvent(new Event('input', { bubbles: true }));
            }
            el.dispatchEvent(new Event('change', { bubbles: true }));
        } else if (el.isContentEditable) {
            const sel = window.getSelection();
            const range = document.createRange();
            range.selectNodeContents(el);
            sel.removeAllRanges();
            sel.addRange(range);
            let ok = false;
            try { ok = document.execCommand('insertText', false, value); } catch (_) {}
            if (!ok || el.textContent.trim() !== value.trim()) {
                el.textContent = value;
                try {
                    el.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, data: value, inputType: 'insertText' }));
                } catch (_) {
                    el.dispatchEvent(new Event('input', { bubbles: true }));
                }
            }
        }
    };

    const isNotebookBusy = (inputEl, composerRoot) => {
        if (!inputEl) return true;
        if (inputEl.disabled || inputEl.readOnly || inputEl.getAttribute('aria-disabled') === 'true') return true;
        if (inputEl.getAttribute('contenteditable') === 'false') return true;

        if (composerRoot) {
            for (const btn of composerRoot.querySelectorAll('button')) {
                if (!isVisible(btn) || isOurUI(btn)) continue;
                const label = (btn.getAttribute('aria-label') || '') + ' ' + (btn.textContent || '');
                if (/stop|stop_circle|停止生成|停止回答|停止/i.test(label)) return true;
            }
        }

        const chatCol = findChatColumn() || document.body;
        for (const sel of ['[role="progressbar"]', 'mat-progress-bar', 'mat-spinner', '.mat-mdc-progress-spinner', '[aria-busy="true"]']) {
            for (const n of chatCol.querySelectorAll(sel)) {
                if (!isOurUI(n) && isVisible(n)) return true;
            }
        }
        return false;
    };

    let observedRoot = null;
    let chatObserver = null;
    const ensureChatObserver = () => {
        const container = findChatColumn();
        if (!container || container === observedRoot) return;
        if (chatObserver) chatObserver.disconnect();
        observedRoot = container;
        chatObserver = new MutationObserver((mutations) => {
            const inputEl = findNativeInput();
            const composer = findComposerRoot(inputEl);
            for (const m of mutations) {
                const target = m.target instanceof Element ? m.target : m.target?.parentElement;
                if (!target || isOurUI(target)) continue;
                if (composer && composer.contains(target)) continue;
                lastChatMutationAt = Date.now();
                if (inFlight && Date.now() - sentAt > 400) sawNewChatMutation = true;
                break;
            }
        });
        chatObserver.observe(container, { childList: true, subtree: true, characterData: true });
    };

    const trySendNext = () => {
        if (sendAttemptLock || inFlight || queue.length === 0) return;

        const inputEl = findNativeInput();
        if (!inputEl) {
            diagHint = '未找到网页输入框';
            renderUI();
            return;
        }
        const composerRoot = findComposerRoot(inputEl);
        if (isNotebookBusy(inputEl, composerRoot)) {
            diagHint = '';
            return;
        }
        if (getInputText(inputEl).trim().length > 0) {
            diagHint = '原生框内有草稿，暂不发送';
            renderUI();
            return;
        }

        sendAttemptLock = true;
        const nextQ = queue[0];
        setNativeInputValue(inputEl, nextQ);

        setTimeout(() => {
            try {
                const btn = findSubmitButton(composerRoot);
                if (!btn) {
                    diagHint = '未找到发送按钮';
                    setNativeInputValue(inputEl, '');
                    renderUI();
                    return;
                }
                if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') {
                    inputEl.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: ' ' }));
                    if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') {
                        diagHint = '发送按钮处于禁用状态';
                        setNativeInputValue(inputEl, '');
                        renderUI();
                        return;
                    }
                }

                diagHint = '';
                queue.shift();
                saveQueue();
                currentQuestion = nextQ;
                inFlight = true;
                sentAt = Date.now();
                lastChatMutationAt = Date.now();
                sawNewChatMutation = false;
                btn.click();
                renderUI();
            } finally {
                sendAttemptLock = false;
            }
        }, 240);
    };

    document.addEventListener('keydown', (e) => {
        if (e.altKey && (e.key === 'q' || e.key === 'Q')) {
            e.preventDefault();
            isSettingsOpen = false;
            isDrawerOpen = !isDrawerOpen;
            renderUI();
            if (isDrawerOpen) setTimeout(() => document.getElementById('gn-batch-input')?.focus({ preventScroll: true }), 40);
            return;
        }

        if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
        const target = e.target instanceof Element ? e.target : null;
        if (!target || isOurUI(target)) return;

        const nativeInput = findNativeInput();
        if (!nativeInput || (target !== nativeInput && !nativeInput.contains(target))) return;

        const composerRoot = findComposerRoot(nativeInput);
        const shouldQueue = inFlight || queue.length > 0 || isNotebookBusy(nativeInput, composerRoot);
        if (!shouldQueue) return;

        const val = getInputText(nativeInput).trim();
        if (!val) return;

        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();

        setNativeInputValue(nativeInput, '');
        queue.push(val);
        saveQueue();
        isAutoRunning = true;
        renderUI();
    }, true);

    setInterval(() => {
        ensureChatObserver();
        if (!isAutoRunning) return;

        const inputEl = findNativeInput();
        const composerRoot = findComposerRoot(inputEl);

        if (inFlight) {
            const now = Date.now();
            const elapsed = now - sentAt;
            const quietMs = now - lastChatMutationAt;
            const settled = !isNotebookBusy(inputEl, composerRoot) &&
                elapsed >= 3000 && quietMs >= 2500 && (sawNewChatMutation || elapsed >= 8000);
            if (settled) {
                inFlight = false;
                currentQuestion = '';
                diagHint = '';
                renderUI();
                if (queue.length === 0) {
                    isAutoRunning = false;
                    renderUI();
                } else {
                    setTimeout(trySendNext, 600);
                }
            }
        } else if (queue.length > 0) {
            if (Date.now() - lastChatMutationAt >= 1200) trySendNext();
        } else {
            isAutoRunning = false;
            diagHint = '';
            renderUI();
        }
    }, 600);

    // ==================== 4. Material 3 极简无感 UI ====================
    const isDarkTheme = () => {
        if (cfg.paperTheme === 'dark') return true;
        const candidates = [document.querySelector('app-root, main'), document.body, document.documentElement].filter(Boolean);
        for (const node of candidates) {
            const bg = getComputedStyle(node).backgroundColor;
            const m = bg.match(/[\d.]+/g);
            if (!m || m.length < 3) continue;
            if (m.length >= 4 && parseFloat(m[3]) === 0) continue;
            const lum = (0.299 * +m[0] + 0.587 * +m[1] + 0.114 * +m[2]) / 255;
            return lum < 0.45;
        }
        return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    };

    const getTheme = () => isDarkTheme() ? {
        bg: '#1e1f20',
        surface: '#282a2c',
        surfaceHover: '#35373a',
        border: '#3c4043',
        text: '#e3e3e3',
        subtext: '#9aa0a6',
        accent: '#a8c7fa',
        accentBg: '#0842a0',
        toggleTrackOff: '#444746',
        toggleTrackOn: '#a8c7fa',
        toggleKnobOn: '#062e6f',
        toggleKnobOff: '#e3e3e3',
        shadow: '0 4px 20px rgba(0,0,0,0.4)'
    } : {
        bg: '#ffffff',
        surface: '#f0f4f9',
        surfaceHover: '#e4e9f0',
        border: '#dadce0',
        text: '#1f1f1f',
        subtext: '#444746',
        accent: '#0b57d0',
        accentBg: '#d3e3fd',
        toggleTrackOff: '#c4c7c5',
        toggleTrackOn: '#0b57d0',
        toggleKnobOn: '#ffffff',
        toggleKnobOff: '#ffffff',
        shadow: '0 2px 12px rgba(0,0,0,0.09)'
    };

    const el = (tag, styles = {}, text = '') => {
        const node = document.createElement(tag);
        Object.assign(node.style, styles);
        if (text) node.textContent = text;
        return node;
    };

    const svgIcon = (paths, size = 15) => {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('width', String(size));
        svg.setAttribute('height', String(size));
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '1.8');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        for (const d of paths) {
            const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            p.setAttribute('d', d);
            svg.appendChild(p);
        }
        return svg;
    };

    const createSwitch = (checked, onChange, theme) => {
        const track = el('button', {
            width: '36px', height: '20px', borderRadius: '999px', border: 'none',
            padding: '2px', cursor: 'pointer', display: 'flex', alignItems: 'center',
            transition: 'background 0.18s ease',
            background: checked ? theme.toggleTrackOn : theme.toggleTrackOff,
            justifyContent: checked ? 'flex-end' : 'flex-start',
            flexShrink: '0'
        });
        const knob = el('span', {
            width: '16px', height: '16px', borderRadius: '50%',
            background: checked ? theme.toggleKnobOn : theme.toggleKnobOff,
            boxShadow: '0 1px 3px rgba(0,0,0,0.2)'
        });
        track.appendChild(knob);
        track.onclick = () => onChange(!checked);
        return track;
    };

    let ui = null;

    const positionDock = () => {
        if (!ui) return;
        const { dock } = ui;
        const nativeInput = findNativeInput();
        const composer = findComposerRoot(nativeInput);
        if (composer) {
            const r = composer.getBoundingClientRect();
            if (r.width > 200 && r.top > 100) {
                const width = Math.max(280, Math.min(r.width - 16, 1100));
                const left = r.left + (r.width - width) / 2;
                const bottom = Math.max(84, window.innerHeight - r.top + 8);
                dock.style.transform = 'none';
                dock.style.left = `${left}px`;
                dock.style.width = `${width}px`;
                dock.style.bottom = `${bottom}px`;
                return;
            }
        }
        dock.style.left = '50%';
        dock.style.transform = 'translateX(-50%)';
        dock.style.width = 'min(680px, calc(100vw - 48px))';
        dock.style.bottom = '96px';
    };

    const renderPopoverContent = (popover, T) => {
        popover.style.background = T.bg;
        popover.style.borderColor = T.border;
        popover.style.color = T.text;
        popover.style.boxShadow = T.shadow;
        popover.replaceChildren();

        // 顶部标题 + 一键重置
        const head = el('div', {
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            padding: '2px 4px 8px', borderBottom: `1px solid ${T.border}`, marginBottom: '6px'
        });
        head.appendChild(el('span', { fontSize: '13px', fontWeight: '600', color: T.text }, '排版与阅读'));
        const resetBtn = el('button', {
            border: 'none', background: 'transparent', color: T.subtext,
            fontSize: '11.5px', cursor: 'pointer', padding: '2px 6px', borderRadius: '6px'
        }, '重置');
        resetBtn.onmouseenter = () => { resetBtn.style.background = T.surface; };
        resetBtn.onmouseleave = () => { resetBtn.style.background = 'transparent'; };
        resetBtn.onclick = () => {
            cfg = Object.assign({}, DEFAULT_CFG);
            saveCfg();
            applyLayoutScan();
            renderUI();
        };
        head.appendChild(resetBtn);
        popover.appendChild(head);

        const mkRow = (title, desc, rightNode) => {
            const row = el('div', {
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                gap: '10px', padding: '7px 4px'
            });
            const left = el('div', { display: 'flex', flexDirection: 'column', gap: '1px' });
            left.appendChild(el('span', { fontSize: '12.5px', fontWeight: '500', color: T.text }, title));
            if (desc) left.appendChild(el('span', { fontSize: '11px', color: T.subtext }, desc));
            row.appendChild(left);
            row.appendChild(rightNode);
            return row;
        };

        // 1. 版心宽度开关 + 连续调节滑块
        popover.appendChild(mkRow('自定义宽度', '调节页面左右留白', createSwitch(cfg.wide, (v) => {
            cfg.wide = v; saveCfg(); applyLayoutScan(); renderUI();
        }, T)));

        if (cfg.wide) {
            const sliderRow = el('div', {
                display: 'flex', alignItems: 'center', gap: '8px',
                padding: '2px 4px 8px'
            });
            const slider = el('input', {
                flex: '1', cursor: 'pointer', accentColor: T.accent, height: '4px', margin: '0'
            });
            slider.type = 'range';
            slider.min = '55';
            slider.max = '100';
            slider.step = '1';
            slider.value = String(cfg.widthPct);

            const pctLabel = el('span', {
                fontSize: '11.5px', color: T.subtext, minWidth: '34px', textAlign: 'right'
            }, `${cfg.widthPct}%`);

            // 拖动滑块时只更新数值与页面宽度，不重绘弹窗DOM，保证丝滑
            slider.oninput = () => {
                cfg.widthPct = Number(slider.value);
                pctLabel.textContent = `${cfg.widthPct}%`;
                applyWidthOnly(findChatColumn());
            };
            slider.onchange = () => {
                saveCfg();
                positionDock();
            };

            sliderRow.appendChild(slider);
            sliderRow.appendChild(pctLabel);
            popover.appendChild(sliderRow);
        }

        // 2. 正文字号
        const stepper = el('div', {
            display: 'flex', alignItems: 'center', gap: '2px',
            background: T.surface, borderRadius: '999px', padding: '2px 4px'
        });
        const mkStepBtn = (txt, delta) => {
            const b = el('button', {
                width: '24px', height: '24px', borderRadius: '50%', border: 'none',
                background: 'transparent', color: T.text, cursor: 'pointer', fontSize: '13px'
            }, txt);
            b.onclick = () => {
                cfg.fontSize = Math.min(26, Math.max(13, cfg.fontSize + delta));
                saveCfg(); syncStyles(); renderUI();
            };
            return b;
        };
        stepper.appendChild(mkStepBtn('−', -1));
        stepper.appendChild(el('span', { fontSize: '12px', minWidth: '34px', textAlign: 'center', color: T.text }, `${cfg.fontSize}px`));
        stepper.appendChild(mkStepBtn('+', 1));
        popover.appendChild(mkRow('正文字号', '', stepper));

        // 3. 行间呼吸（三档分段胶囊）
        const mkSegGroup = (items, currentVal, onPick) => {
            const box = el('div', {
                display: 'flex', background: T.surface, borderRadius: '999px', padding: '2px', gap: '2px'
            });
            for (const [key, label] of items) {
                const active = key === currentVal;
                const b = el('button', {
                    border: 'none', borderRadius: '999px', padding: '3px 8px',
                    fontSize: '11.5px', cursor: 'pointer', fontWeight: active ? '600' : '400',
                    background: active ? T.bg : 'transparent',
                    color: active ? T.accent : T.subtext,
                    boxShadow: active ? '0 1px 3px rgba(0,0,0,0.1)' : 'none'
                }, label);
                b.onclick = () => onPick(key);
                box.appendChild(b);
            }
            return box;
        };

        popover.appendChild(mkRow('行间呼吸', '', mkSegGroup(
            [['compact', '紧凑'], ['normal', '标准'], ['loose', '宽松']],
            cfg.lineSpacing,
            (k) => { cfg.lineSpacing = k; saveCfg(); syncStyles(); renderUI(); }
        )));

        // 4. 正文字体
        popover.appendChild(mkRow('正文字体', '', mkSegGroup(
            [['sans', '黑体'], ['serif', '书卷宋体']],
            cfg.fontFamily,
            (k) => { cfg.fontFamily = k; saveCfg(); syncStyles(); renderUI(); }
        )));

        // 5. 护眼底色小圆点
        const swatchBox = el('div', { display: 'flex', alignItems: 'center', gap: '7px' });
        for (const [key, info] of Object.entries(PAPER_THEMES)) {
            const active = cfg.paperTheme === key;
            const dot = el('button', {
                width: '20px', height: '20px', borderRadius: '50%', padding: '0', cursor: 'pointer',
                background: info.swatch,
                border: active ? `2px solid ${T.accent}` : `1px solid ${T.border}`,
                boxShadow: active ? `0 0 0 2px ${T.accentBg}` : 'none'
            });
            dot.title = info.label;
            dot.onclick = () => {
                cfg.paperTheme = key;
                saveCfg();
                syncStyles();
                renderUI();
            };
            swatchBox.appendChild(dot);
        }
        popover.appendChild(mkRow('阅读底色', '', swatchBox));

        popover.appendChild(el('div', { height: '1px', background: T.border, margin: '6px 0' }));

        // 6. 防跳底开关
        popover.appendChild(mkRow('禁止自动跳底', '点击引用编号时自动临时放行', createSwitch(cfg.scrollLock, (v) => {
            cfg.scrollLock = v; saveCfg(); syncStyles(); renderUI();
        }, T)));

        // 7. 批量提问入口
        const openBatchBtn = el('button', {
            width: '100%', marginTop: '6px', padding: '7px 10px', border: 'none', borderRadius: '10px',
            background: T.surface, color: T.text, fontSize: '12px', fontWeight: '500',
            cursor: 'pointer', textAlign: 'center'
        }, '批量导入问题队列 (Alt+Q)');
        openBatchBtn.onclick = () => {
            isSettingsOpen = false;
            isDrawerOpen = true;
            renderUI();
            setTimeout(() => document.getElementById('gn-batch-input')?.focus({ preventScroll: true }), 50);
        };
        popover.appendChild(openBatchBtn);
    };

    const renderUI = () => {
        if (!ui) return;
        const T = getTheme();
        const { cornerPill, queueBtn, queueLabel, divider, tuneBtn, popover, dock } = ui;

        cornerPill.style.background = T.bg;
        cornerPill.style.borderColor = T.border;
        cornerPill.style.boxShadow = T.shadow;
        divider.style.background = T.border;

        queueBtn.style.color = (queue.length > 0 || isDrawerOpen) ? T.accent : T.subtext;
        queueLabel.textContent = queue.length > 0 ? `队列(${queue.length})` : '队列';
        tuneBtn.style.color = isSettingsOpen ? T.accent : T.subtext;

        popover.style.display = isSettingsOpen ? 'flex' : 'none';
        if (isSettingsOpen) {
            renderPopoverContent(popover, T);
        }

        const showDock = isDrawerOpen || queue.length > 0 || inFlight;
        dock.style.display = showDock ? 'flex' : 'none';
        if (showDock) {
            dock.replaceChildren();

            if (isDrawerOpen) {
                const card = el('div', {
                    background: T.bg, border: `1px solid ${T.border}`, borderRadius: '16px',
                    boxShadow: T.shadow, overflow: 'hidden', display: 'flex', flexDirection: 'column',
                    marginBottom: '6px'
                });

                if (queue.length > 0) {
                    const list = el('div', { maxHeight: '165px', overflowY: 'auto', padding: '6px 8px' });
                    queue.forEach((q, idx) => {
                        const row = el('div', {
                            display: 'flex', alignItems: 'center', gap: '8px',
                            padding: '5px 8px', borderRadius: '8px', fontSize: '12.5px', color: T.text
                        });
                        row.onmouseenter = () => { row.style.background = T.surface; actions.style.opacity = '1'; };
                        row.onmouseleave = () => { row.style.background = 'transparent'; actions.style.opacity = '0'; };

                        row.appendChild(el('span', { color: T.subtext, fontSize: '11.5px', minWidth: '16px' }, `${idx + 1}.`));
                        const txt = el('span', { flex: '1', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, q);
                        txt.title = q;
                        row.appendChild(txt);

                        const actions = el('div', { display: 'flex', gap: '4px', opacity: '0', transition: 'opacity 0.12s' });
                        const mkTiny = (label, fn) => {
                            const b = el('button', {
                                border: 'none', background: T.surfaceHover, color: T.text,
                                borderRadius: '6px', padding: '2px 6px', fontSize: '11px', cursor: 'pointer'
                            }, label);
                            b.onclick = fn;
                            return b;
                        };
                        if (idx > 0) actions.appendChild(mkTiny('↑', () => {
                            [queue[idx - 1], queue[idx]] = [queue[idx], queue[idx - 1]];
                            saveQueue(); renderUI();
                        }));
                        actions.appendChild(mkTiny('删除', () => {
                            queue.splice(idx, 1); saveQueue(); renderUI();
                        }));
                        row.appendChild(actions);
                        list.appendChild(row);
                    });
                    card.appendChild(list);
                }

                const inputWrap = el('div', {
                    padding: '8px 10px', background: T.surface,
                    borderTop: queue.length > 0 ? `1px solid ${T.border}` : 'none',
                    display: 'flex', flexDirection: 'column', gap: '6px'
                });
                const ta = el('textarea', {
                    width: '100%', boxSizing: 'border-box', minHeight: '54px', maxHeight: '110px',
                    border: `1px solid ${T.border}`, borderRadius: '10px', padding: '7px 10px',
                    background: T.bg, color: T.text, fontSize: '12.5px', resize: 'vertical', outline: 'none'
                });
                ta.id = 'gn-batch-input';
                ta.placeholder = '输入问题：Enter 加入1条（Shift+Enter换行），或粘贴多行后点“按行批量加入”';

                const addOne = () => {
                    const v = ta.value.trim();
                    if (!v) return;
                    queue.push(v); ta.value = ''; saveQueue();
                    isAutoRunning = true; renderUI();
                };
                const addMany = () => {
                    const lines = ta.value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
                    if (!lines.length) return;
                    queue.push(...lines); ta.value = ''; saveQueue();
                    isAutoRunning = true; renderUI();
                };
                ta.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                        e.preventDefault(); addOne();
                    }
                });

                const btnRow = el('div', { display: 'flex', alignItems: 'center', gap: '6px', justifyContent: 'space-between' });
                const leftBtns = el('div', { display: 'flex', gap: '6px' });
                const mkPillBtn = (txt, primary, fn) => {
                    const b = el('button', {
                        border: 'none', borderRadius: '8px', padding: '5px 10px', fontSize: '12px',
                        fontWeight: '500', cursor: 'pointer',
                        background: primary ? T.accentBg : T.bg,
                        color: primary ? T.accent : T.text
                    }, txt);
                    b.onclick = fn;
                    return b;
                };
                leftBtns.appendChild(mkPillBtn('加入 1 条', false, addOne));
                leftBtns.appendChild(mkPillBtn('按行批量加入', true, addMany));

                const rightBtns = el('div', { display: 'flex', gap: '6px' });
                if (queue.length > 0) {
                    rightBtns.appendChild(mkPillBtn('清空', false, () => {
                        queue = []; diagHint = ''; saveQueue(); renderUI();
                    }));
                }
                rightBtns.appendChild(mkPillBtn('收起', false, () => {
                    isDrawerOpen = false; renderUI();
                }));

                btnRow.appendChild(leftBtns);
                btnRow.appendChild(rightBtns);
                inputWrap.appendChild(ta);
                inputWrap.appendChild(btnRow);
                card.appendChild(inputWrap);
                dock.appendChild(card);
            }

            const bar = el('div', {
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                gap: '10px', padding: '5px 12px', borderRadius: '999px',
                background: T.surface, border: `1px solid ${T.border}`,
                fontSize: '12px', color: T.text
            });

            const statusLeft = el('div', {
                display: 'flex', alignItems: 'center', gap: '7px',
                flex: '1', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis'
            });
            const dot = el('span', {
                width: '7px', height: '7px', borderRadius: '50%', flexShrink: '0',
                background: inFlight ? '#e37400' : (isAutoRunning ? '#1e8e3e' : T.subtext)
            });
            let msg = '排队就绪';
            if (inFlight) {
                const p = currentQuestion.length > 22 ? currentQuestion.slice(0, 22) + '…' : currentQuestion;
                msg = `正在回答「${p}」` + (queue.length ? ` · 还有 ${queue.length} 条排队` : '');
            } else if (diagHint && isAutoRunning) {
                msg = `${diagHint} · 待发 ${queue.length} 条`;
            } else if (isAutoRunning && queue.length > 0) {
                msg = `自动发送中 · 待发 ${queue.length} 条`;
            } else if (queue.length > 0) {
                msg = `已暂停 · 还有 ${queue.length} 条排队`;
            } else {
                msg = '问题队列（忙时按 Enter 可直接入队）';
            }
            statusLeft.appendChild(dot);
            statusLeft.appendChild(el('span', { overflow: 'hidden', textOverflow: 'ellipsis' }, msg));

            const barRight = el('div', { display: 'flex', alignItems: 'center', gap: '4px', flexShrink: '0' });
            const mkLink = (txt, fn) => {
                const b = el('button', {
                    border: 'none', background: 'transparent', color: T.accent,
                    fontSize: '12px', fontWeight: '500', padding: '2px 6px',
                    borderRadius: '6px', cursor: 'pointer'
                }, txt);
                b.onmouseenter = () => { b.style.background = T.surfaceHover; };
                b.onmouseleave = () => { b.style.background = 'transparent'; };
                b.onclick = fn;
                return b;
            };

            if (inFlight) {
                barRight.appendChild(mkLink('下一条', () => {
                    inFlight = false; currentQuestion = ''; diagHint = ''; renderUI();
                    if (isAutoRunning && queue.length > 0) trySendNext();
                }));
            }
            if (queue.length > 0 || inFlight) {
                barRight.appendChild(mkLink(isAutoRunning ? '暂停' : '继续', () => {
                    isAutoRunning = !isAutoRunning; diagHint = ''; renderUI();
                }));
            }
            barRight.appendChild(mkLink(isDrawerOpen ? '收起' : '展开', () => {
                isDrawerOpen = !isDrawerOpen; renderUI();
            }));

            bar.appendChild(statusLeft);
            bar.appendChild(barRight);
            dock.appendChild(bar);
        }

        positionDock();
    };

    const ensureUI = () => {
        syncStyles();
        if (!document.body || document.getElementById('gn-corner-pill')) return;

        const cornerPill = el('div', {
            position: 'fixed',
            bottom: '76px',
            right: '20px',
            zIndex: '2147483640',
            display: 'flex',
            alignItems: 'center',
            gap: '2px',
            padding: '3px 6px',
            borderRadius: '999px',
            border: '1px solid',
            fontFamily: 'system-ui, -apple-system, sans-serif'
        });
        cornerPill.id = 'gn-corner-pill';

        const mkPillBtn = (iconNode, labelText) => {
            const b = el('button', {
                border: 'none', borderRadius: '999px', background: 'transparent',
                display: 'flex', alignItems: 'center', gap: '4px',
                padding: '4px 8px', fontSize: '12px', fontWeight: '500',
                cursor: 'pointer', transition: 'background 0.15s'
            });
            b.onmouseenter = () => { b.style.background = getTheme().surfaceHover; };
            b.onmouseleave = () => { b.style.background = 'transparent'; };
            b.appendChild(iconNode);
            const span = el('span', {}, labelText);
            b.appendChild(span);
            return { btn: b, label: span };
        };

        const qObj = mkPillBtn(svgIcon(['M4 6h16', 'M4 12h10', 'M4 18h7', 'M17 15v6', 'M14 18h6'], 14), '队列');
        qObj.btn.title = '问题队列 / 批量提问 (Alt+Q)';
        qObj.btn.onclick = (e) => {
            e.stopPropagation();
            isSettingsOpen = false;
            isDrawerOpen = !isDrawerOpen;
            renderUI();
            if (isDrawerOpen) setTimeout(() => document.getElementById('gn-batch-input')?.focus({ preventScroll: true }), 40);
        };

        const divider = el('span', { width: '1px', height: '14px' });

        const tObj = mkPillBtn(svgIcon(['M4 21v-7', 'M4 10V3', 'M12 21v-9', 'M12 8V3', 'M20 21v-5', 'M20 12V3', 'M1 14h6', 'M9 8h6', 'M17 16h6'], 14), '排版');
        tObj.btn.title = '简悦风阅读排版与防跳底设置';
        tObj.btn.onclick = (e) => {
            e.stopPropagation();
            isSettingsOpen = !isSettingsOpen;
            renderUI();
        };

        cornerPill.appendChild(qObj.btn);
        cornerPill.appendChild(divider);
        cornerPill.appendChild(tObj.btn);
        document.body.appendChild(cornerPill);

        const popover = el('div', {
            position: 'fixed',
            bottom: '118px',
            right: '20px',
            zIndex: '2147483645',
            width: '284px',
            borderRadius: '16px',
            border: '1px solid',
            padding: '10px 12px',
            display: 'none',
            flexDirection: 'column',
            fontFamily: 'system-ui, -apple-system, sans-serif'
        });
        popover.id = 'gn-settings-popover';
        popover.onclick = (e) => e.stopPropagation();
        document.body.appendChild(popover);

        const dock = el('div', {
            position: 'fixed', zIndex: '2147483640',
            display: 'none', flexDirection: 'column',
            fontFamily: 'system-ui, -apple-system, sans-serif'
        });
        dock.id = 'gn-queue-dock';
        document.body.appendChild(dock);

        document.addEventListener('click', (e) => {
            const t = e.target instanceof Element ? e.target : null;
            if (isSettingsOpen && t && !t.closest('#gn-settings-popover') && !t.closest('#gn-corner-pill')) {
                isSettingsOpen = false;
                renderUI();
            }
        });

        window.addEventListener('resize', () => {
            applyLayoutScan();
            positionDock();
        });

        ui = {
            cornerPill,
            queueBtn: qObj.btn,
            queueLabel: qObj.label,
            divider,
            tuneBtn: tObj.btn,
            popover,
            dock
        };
        renderUI();
        applyLayoutScan();
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', ensureUI);
    } else {
        ensureUI();
    }
    setInterval(() => {
        ensureUI();
        applyLayoutScan();
        positionDock();
    }, 1000);
})(); // ==END==