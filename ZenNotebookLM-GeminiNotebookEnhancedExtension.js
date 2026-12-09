// ==UserScript==
// @name         Gemini & NotebookLM 无感增强套件 (禁跳底+原位排队+简悦风排版)
// @namespace    http://tampermonkey.net/
// @version      4.7
// @description  支持 NotebookLM & Gemini 主站：右下角极简排版入口 + Gemini 默认高思考(High)锁定 + 忙时无感单条排队（Cmd/Ctrl+Enter）+ 点击引用自动放行滚动 + 简悦风排版
// @match        https://notebooklm.google.com/*
// @match        https://notebook.google.com/*
// @match        https://gemini.google.com/*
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
        highThinking: true,    // Gemini 主站：默认锁定高思考等级 (High)
        wide: true,
        widthPct: 86,          // 版心宽度 55 ~ 100 (%)
        fontSize: 17,          // 正文字号 13 ~ 26 (px)
        lineSpacing: 'normal', // compact | normal | loose
        fontFamily: 'sans',    // sans | serif
        paperTheme: 'auto'     // auto | warm | green | gray | dark
    };

    const loadCfg = () => {
        const next = Object.assign({}, DEFAULT_CFG);
        try {
            const savedCfg = localStorage.getItem(CFG_KEY);
            if (savedCfg) Object.assign(next, JSON.parse(savedCfg));
        } catch (_) {}
        return next;
    };

    const IS_GEMINI_SITE = location.hostname === 'gemini.google.com';

    const getNotebookKey = () => {
        const p = location.pathname || 'root';
        const nb = p.match(/\/notebook\/([^/?#]+)/);
        if (nb) return nb[1];
        const clean = p.replace(/^\/u\/\d+(?=\/|$)/, '');
        const gemApp = clean.match(/^\/app\/([^/?#]+)/);
        if (gemApp) return `gem_${gemApp[1]}`;
        const gemCustom = clean.match(/^\/gem\/[^/?#]+\/([^/?#]+)/);
        if (gemCustom) return `gem_${gemCustom[1]}`;
        return p;
    };
    const isFreshGeminiScope = (key) => (
        key === '/' ||
        /^(\/u\/\d+)?\/app\/?$/.test(key) ||
        /^(\/u\/\d+)?\/gem\/[^/?#]+\/?$/.test(key)
    );
    const getQueueStorageKey = () => `${QUEUE_KEY}_${getNotebookKey()}`;

    const loadQueueForCurrentNotebook = () => {
        const scopedKey = getQueueStorageKey();
        try {
            const scoped = localStorage.getItem(scopedKey);
            if (scoped !== null) {
                const parsed = JSON.parse(scoped);
                return Array.isArray(parsed) ? parsed.filter(x => typeof x === 'string' && x.trim()) : [];
            }
            // 仅首次迁移旧版未分笔记本的队列，避免跨笔记本串线
            const legacy = localStorage.getItem(QUEUE_KEY);
            if (legacy !== null) {
                localStorage.removeItem(QUEUE_KEY);
                const parsed = JSON.parse(legacy);
                if (Array.isArray(parsed) && parsed.length > 0) {
                    const clean = parsed.filter(x => typeof x === 'string' && x.trim());
                    localStorage.setItem(scopedKey, JSON.stringify(clean));
                    return clean;
                }
            }
        } catch (_) {}
        return [];
    };

    let cfg = loadCfg();
    let activeNotebookKey = getNotebookKey();
    let queue = loadQueueForCurrentNotebook();

    const saveCfg = () => { try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch (_) {} };
    const saveQueue = () => { try { localStorage.setItem(getQueueStorageKey(), JSON.stringify(queue)); } catch (_) {} };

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
    let layoutDirty = true;
    let lastStyleKey = '';
    let lastWidthStateKey = '';

    const isOurUI = (node) => {
        if (!node || !(node instanceof Element)) return false;
        return Boolean(
            node.closest('#gn-corner-pill') ||
            node.closest('#gn-settings-popover') ||
            node.closest('#gn-queue-dock') ||
            node.closest('#gn-busy-overlay')
        );
    };

    const isVisible = (node) => {
        if (!node) return false;
        const r = node.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
    };

    // ==================== 1. 无感防跳底（作用域限制 + 点击引用自动放行） ====================
    const isScrollLocked = () => cfg.scrollLock && Date.now() > tempUnlockUntil;

    const shouldBlockScrollFor = (targetEl) => {
        if (!isScrollLocked()) return false;
        if (!targetEl || !(targetEl instanceof Element)) return true;
        if (isOurUI(targetEl)) return false;
        const chatCol = document.querySelector('.gn-chat-col');
        if (chatCol) {
            return targetEl === chatCol ||
                chatCol.contains(targetEl) ||
                targetEl === document.documentElement ||
                targetEl === document.body;
        }
        return true;
    };

    for (const method of ['scrollIntoView', 'scrollIntoViewIfNeeded', 'scrollTo', 'scroll', 'scrollBy']) {
        const orig = Element.prototype[method];
        if (typeof orig === 'function') {
            Element.prototype[method] = function(...args) {
                if (shouldBlockScrollFor(this)) return;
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
                if (shouldBlockScrollFor(this)) return;
                scrollTopDesc.set.call(this, val);
            },
            configurable: true
        });
    }

    const origFocus = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function(options) {
        if (shouldBlockScrollFor(this)) {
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

        const clickable = target.closest('button, a, [role="button"], [role="link"], span, sup, mat-icon');
        if (!clickable) return;

        const meta = (clickable.getAttribute('aria-label') || '') + ' ' +
            (clickable.className && typeof clickable.className === 'string' ? clickable.className : '');
        const txt = (clickable.textContent || '').trim();
        const isCitation = (/^\d{1,3}$/.test(txt) && Boolean(clickable.closest('.gn-chat-col, chat-panel, .chat-panel'))) ||
            Boolean(clickable.closest('.citation-marker, [class*="citation"], [data-citation]')) ||
            /citation|source|reference|arrow_downward|south|keyboard_arrow_down|引用|来源|底部|向下/i.test(meta) ||
            /^(arrow_downward|south|keyboard_arrow_down)$/i.test(txt);

        if (isCitation) {
            tempUnlockUntil = Date.now() + 1200;
        }
    }, true);

    // ==================== 2. 简悦风阅读排版引擎 ====================
    const PAPER_THEMES = {
        auto:  { label: '原生', swatch: '#ffffff', bg: null, surface: null, text: null, sub: null, border: null, link: null },
        warm:  { label: '暖纸', swatch: '#f6f1e7', bg: '#f6f1e7', surface: '#ece5d6', text: '#2b2620', sub: '#6b6257', border: '#dfd7c5', link: '#0b57d0' },
        green: { label: '护眼', swatch: '#ebf3eb', bg: '#ebf3eb', surface: '#dfeadf', text: '#1d2b1f', sub: '#516354', border: '#ceddce', link: '#0d652d' },
        gray:  { label: '柔灰', swatch: '#f1f3f5', bg: '#f1f3f5', surface: '#e4e7eb', text: '#222428', sub: '#5c6066', border: '#d8dce2', link: '#0b57d0' },
        dark:  { label: '夜读', swatch: '#1c1d1f', bg: '#1c1d1f', surface: '#282a2e', text: '#d8dadf', sub: '#9aa0a6', border: '#383a3f', link: '#8ab4f8' }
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

    const isDarkTheme = () => {
        if (cfg.paperTheme === 'dark') return true;
        if (cfg.paperTheme === 'warm' || cfg.paperTheme === 'green' || cfg.paperTheme === 'gray') return false;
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

    const findChatColumn = () => {
        const explicit = document.querySelector('chat-panel, .chat-panel, chat-window');
        if (explicit) return explicit;
        const inputEl = findNativeInput();
        if (!inputEl) return null;

        let cur = inputEl.parentElement;
        let best = null;
        while (cur && cur !== document.body && cur !== document.documentElement) {
            const rect = cur.getBoundingClientRect();
            if (rect.top >= 0 && rect.height > 300 && rect.width > 250) {
                const hasMessages = Boolean(cur.querySelector(
                    'labs-tailwind-doc-viewer, .message-text-content, .to-user-container, .messages-container, ' +
                    'model-response, user-query, message-content, .markdown, infinite-scroller'
                ));
                const parent = cur.parentElement;
                if (parent) {
                    const siblings = Array.from(parent.children).filter(
                        c => c !== cur && c.getBoundingClientRect().height > 300
                    );
                    if (siblings.length > 0 && hasMessages) return cur;
                    if (siblings.length > 0 && !best) best = cur;
                }
                if (hasMessages) best = cur;
                else if (!best) best = cur;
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

        const dark = isDarkTheme();
        const styleKey = `${cfg.scrollLock}|${cfg.fontSize}|${cfg.lineSpacing}|${cfg.fontFamily}|${cfg.paperTheme}|${dark}`;
        if (style.textContent && styleKey === lastStyleKey) return;
        lastStyleKey = styleKey;

        const sp = LINE_SPACINGS[cfg.lineSpacing] || LINE_SPACINGS.normal;
        const ff = FONT_FAMILIES[cfg.fontFamily] || FONT_FAMILIES.sans;
        const pt = PAPER_THEMES[cfg.paperTheme] || PAPER_THEMES.auto;
        const T = getTheme();

        const anchorCss = cfg.scrollLock ? '.gn-chat-col, .gn-chat-col * { overflow-anchor: none !important; }' : '';

        const fontFamilyRule = ff.css ? `font-family: ${ff.css} !important;` : '';
        const nonUiExclude = ':not(button):not(button *):not([role="button"]):not([role="button"] *):not(pre):not(pre *):not(code):not(code *):not(mat-icon):not(.mat-icon):not(.material-icons):not(.material-symbols-outlined):not(.material-symbols-rounded):not(svg):not(svg *):not(.citation-marker):not([class*="citation"]):not([class*="chip"]):not([class*="badge"])';
        const typoCss = `
            .gn-chat-col {
                --gn-fs: ${cfg.fontSize}px;
                --gn-lh: ${sp.lh};
            }
            .gn-chat-col :where(
                p, li, blockquote, td, th,
                .message-text-content,
                .message-content,
                .to-user-container,
                labs-tailwind-doc-viewer,
                labs-tailwind-structural-element-view-v2,
                model-response,
                user-query,
                .query-text,
                .response-container-content,
                [class*="paragraph"],
                [class*="markdown"],
                textarea.query-box-input,
                rich-textarea .ql-editor,
                [role="textbox"]
            ) {
                font-size: var(--gn-fs) !important;
                line-height: var(--gn-lh) !important;
                ${fontFamilyRule}
            }
            /* 覆盖 Angular / Tailwind 内层 span、div 自带的显式字号与字体（保留按钮、图标、角标、代码块与标题） */
            .gn-chat-col :where(
                .message-text-content,
                .message-content,
                .to-user-container,
                labs-tailwind-doc-viewer,
                labs-tailwind-structural-element-view-v2,
                model-response,
                user-query,
                .query-text,
                .markdown,
                p, li, blockquote, td, th
            ) :where(div, span, a, strong, em, b, i, u, mark)${nonUiExclude} {
                font-size: inherit !important;
                line-height: inherit !important;
                ${fontFamilyRule}
            }
            .gn-chat-col :where(p, li, labs-tailwind-doc-viewer [class*="paragraph"], labs-tailwind-structural-element-view-v2) {
                margin-bottom: ${sp.pGap} !important;
            }
            .gn-chat-col h1, .gn-chat-col h2, .gn-chat-col h3, .gn-chat-col h4 {
                ${fontFamilyRule}
            }
            .gn-chat-col h1 { font-size: calc(var(--gn-fs) * 1.38) !important; line-height: 1.4 !important; }
            .gn-chat-col h2 { font-size: calc(var(--gn-fs) * 1.24) !important; line-height: 1.45 !important; }
            .gn-chat-col h3 { font-size: calc(var(--gn-fs) * 1.12) !important; line-height: 1.5 !important; }
            .gn-chat-col h4 { font-size: calc(var(--gn-fs) * 1.05) !important; line-height: 1.5 !important; }
            .gn-chat-col :where(h1, h2, h3, h4) :where(span, strong, em, b, i, a) {
                font-size: inherit !important;
                line-height: inherit !important;
            }
            .gn-chat-col pre, .gn-chat-col code {
                font-size: calc(var(--gn-fs) * 0.9) !important;
                line-height: 1.55 !important;
            }
            .gn-chat-col :where(pre, code) * {
                font-size: inherit !important;
                line-height: inherit !important;
            }
        `;

        const paperCss = pt.bg ? `
            .gn-chat-col,
            .gn-chat-col .chat-panel-content,
            .gn-chat-col .messages-container,
            .gn-chat-col .chat-messages,
            .gn-chat-col chat-window,
            .gn-chat-col infinite-scroller,
            .gn-chat-col .chat-container,
            .gn-chat-col .conversation-container {
                background-color: ${pt.bg} !important;
            }
            .gn-chat-col p,
            .gn-chat-col li,
            .gn-chat-col h1,
            .gn-chat-col h2,
            .gn-chat-col h3,
            .gn-chat-col h4,
            .gn-chat-col blockquote,
            .gn-chat-col td,
            .gn-chat-col th,
            .gn-chat-col strong,
            .gn-chat-col em,
            .gn-chat-col .message-text-content,
            .gn-chat-col .message-content,
            .gn-chat-col .markdown,
            .gn-chat-col .query-text,
            .gn-chat-col model-response,
            .gn-chat-col user-query,
            .gn-chat-col labs-tailwind-doc-viewer {
                color: ${pt.text} !important;
            }
            .gn-chat-col a {
                color: ${pt.link} !important;
            }
            .gn-chat-col blockquote {
                border-left-color: ${pt.border} !important;
                color: ${pt.sub} !important;
            }
            .gn-chat-col pre,
            .gn-chat-col code {
                background-color: ${pt.surface} !important;
                color: ${pt.text} !important;
                border-color: ${pt.border} !important;
            }
            .gn-chat-col table,
            .gn-chat-col th,
            .gn-chat-col td {
                border-color: ${pt.border} !important;
            }
            .gn-chat-col th {
                background-color: ${pt.surface} !important;
            }
            .gn-chat-col .to-user-container,
            .gn-chat-col .message-content {
                background-color: transparent !important;
            }
            .gn-chat-col .user-query-bubble-with-background {
                background-color: ${pt.surface} !important;
            }
            .gn-chat-col textarea.query-box-input,
            .gn-chat-col rich-textarea .ql-editor,
            .gn-chat-col [role="textbox"] {
                color: ${pt.text} !important;
            }
            ${cfg.paperTheme === 'dark' ? `
                .gn-chat-col .query-box,
                .gn-chat-col .omnibar-container,
                .gn-chat-col .input-area-container,
                .gn-chat-col input-area-v2,
                .gn-chat-col form {
                    background-color: ${pt.surface} !important;
                    border-color: ${pt.border} !important;
                }
                .gn-chat-col button {
                    color: ${pt.text} !important;
                }
            ` : ''}
        ` : '';

        const uiCss = `
            #gn-corner-pill, #gn-settings-popover, #gn-queue-dock, #gn-busy-overlay {
                --gn-bg: ${T.bg};
                --gn-surface: ${T.surface};
                --gn-surface-hover: ${T.surfaceHover};
                --gn-border: ${T.border};
                --gn-text: ${T.text};
                --gn-subtext: ${T.subtext};
                --gn-accent: ${T.accent};
                --gn-accent-bg: ${T.accentBg};
                --gn-shadow: ${T.shadow};
                font-family: system-ui, -apple-system, sans-serif;
                color: var(--gn-text);
            }
            .gn-pill-btn {
                border: none; border-radius: 999px; background: transparent;
                display: flex; align-items: center; gap: 4px;
                padding: 4px 8px; font-size: 12px; font-weight: 500;
                cursor: pointer; transition: background 0.15s;
            }
            .gn-pill-btn:hover { background: var(--gn-surface-hover); }
            .gn-link-btn {
                border: none; background: transparent; color: var(--gn-accent);
                font-size: 12px; font-weight: 500; padding: 2px 6px;
                border-radius: 6px; cursor: pointer;
            }
            .gn-link-btn:hover { background: var(--gn-surface-hover); }
            .gn-ghost-btn {
                border: none; background: transparent; color: var(--gn-subtext);
                font-size: 11.5px; cursor: pointer; padding: 2px 6px; border-radius: 6px;
            }
            .gn-ghost-btn:hover { background: var(--gn-surface); }
            .gn-q-row {
                display: flex; align-items: center; gap: 8px;
                padding: 5px 8px; border-radius: 8px; font-size: 12.5px; color: var(--gn-text);
            }
            .gn-q-row:hover { background: var(--gn-surface); }
            .gn-q-actions { display: flex; gap: 4px; opacity: 0; transition: opacity 0.12s; }
            .gn-q-row:hover .gn-q-actions { opacity: 1; }
            .gn-tiny-btn {
                border: none; background: var(--gn-surface-hover); color: var(--gn-text);
                border-radius: 6px; padding: 2px 6px; font-size: 11px; cursor: pointer;
            }
        `;

        const geminiUiCss = IS_GEMINI_SITE ? `
            html.gn-silent-mode-switch .cdk-overlay-pane:has(gem-menu),
            html.gn-silent-mode-switch bard-mode-switcher .cdk-overlay-pane {
                opacity: 0 !important;
                pointer-events: none !important;
                transition: none !important;
            }
        ` : '';

        style.textContent = anchorCss + typoCss + paperCss + geminiUiCss + uiCss;
    };

    let chatResizeObs = null;
    let lastObservedChatEl = null;

    const applyLayoutScan = (forceWidth = false) => {
        syncStyles();
        const chatCol = findChatColumn();
        if (!chatCol) return;

        if (!chatCol.classList.contains('gn-chat-col')) {
            document.querySelectorAll('.gn-chat-col').forEach(n => n.classList.remove('gn-chat-col'));
            chatCol.classList.add('gn-chat-col');
            layoutDirty = true;
        }

        if (typeof ResizeObserver !== 'undefined' && chatCol !== lastObservedChatEl) {
            if (chatResizeObs) chatResizeObs.disconnect();
            lastObservedChatEl = chatCol;
            chatResizeObs = new ResizeObserver(() => {
                if (cfg.wide) applyWidthOnly(chatCol, false);
                lastDockPosKey = '';
                positionDock();
                syncBusyOverlay();
            });
            chatResizeObs.observe(chatCol);
            layoutDirty = true;
        }

        applyWidthOnly(chatCol, forceWidth);
    };

    const setWidthOnNode = (node, targetVal) => {
        if (node.dataset.gnWidened !== '1') {
            node.dataset.gnOrigMw = node.style.maxWidth || '';
            node.dataset.gnOrigMl = node.style.marginLeft || '';
            node.dataset.gnOrigMr = node.style.marginRight || '';
            node.dataset.gnWidened = '1';
        }
        node.style.setProperty('max-width', targetVal, 'important');
        if (cfg.widthPct < 98) {
            node.style.setProperty('margin-left', 'auto', 'important');
            node.style.setProperty('margin-right', 'auto', 'important');
        } else {
            if (node.dataset.gnOrigMl) node.style.marginLeft = node.dataset.gnOrigMl;
            else node.style.removeProperty('margin-left');
            if (node.dataset.gnOrigMr) node.style.marginRight = node.dataset.gnOrigMr;
            else node.style.removeProperty('margin-right');
        }
    };

    const restoreWidenedNodes = () => {
        document.querySelectorAll('[data-gn-widened="1"]').forEach(node => {
            if (node.dataset.gnOrigMw) node.style.maxWidth = node.dataset.gnOrigMw;
            else node.style.removeProperty('max-width');
            if (node.dataset.gnOrigMl) node.style.marginLeft = node.dataset.gnOrigMl;
            else node.style.removeProperty('margin-left');
            if (node.dataset.gnOrigMr) node.style.marginRight = node.dataset.gnOrigMr;
            else node.style.removeProperty('margin-right');
            delete node.dataset.gnWidened;
            delete node.dataset.gnOrigMw;
            delete node.dataset.gnOrigMl;
            delete node.dataset.gnOrigMr;
        });
        document.querySelectorAll('[data-gn-width-checked="1"]').forEach(node => {
            delete node.dataset.gnWidthChecked;
        });
        lastWidthStateKey = '';
    };

    const applyWidthOnly = (chatCol, forceFullScan = false) => {
        if (!chatCol) return;

        if (!cfg.wide) {
            restoreWidenedNodes();
            layoutDirty = false;
            return;
        }

        // 用像素精准控制版心宽度，防止多层嵌套百分比连续缩水，并保证滚动条始终贴在最外侧
        const availableW = Math.max(420, chatCol.clientWidth - 28);
        const targetVal = cfg.widthPct >= 98
            ? '100%'
            : `${Math.max(400, Math.round(availableW * (cfg.widthPct / 100)))}px`;
        const stateKey = `${targetVal}|${cfg.widthPct >= 98}|${chatCol.clientWidth}`;

        if (!forceFullScan && !layoutDirty && stateKey === lastWidthStateKey) return;

        // 仅滑块拖动、无新增 DOM 时，只更新已标记的少量外层容器，跳过全量 getComputedStyle
        if (!forceFullScan && !layoutDirty) {
            lastWidthStateKey = stateKey;
            chatCol.style.setProperty('max-width', '100%', 'important');
            chatCol.querySelectorAll('[data-gn-widened="1"]').forEach(node => {
                if (!isOurUI(node)) setWidthOnNode(node, targetVal);
            });
            return;
        }

        lastWidthStateKey = stateKey;
        layoutDirty = false;

        chatCol.style.setProperty('max-width', '100%', 'important');
        const nodes = chatCol.querySelectorAll(
            'div, section, article, form, mat-card, labs-tailwind-doc-viewer, ' +
            'conversation-container, input-container, response-container, chat-window-content'
        );

        for (const node of nodes) {
            if (isOurUI(node)) continue;
            if (node.dataset.gnWidened === '1') {
                setWidthOnNode(node, targetVal);
                continue;
            }
            if (!forceFullScan && node.dataset.gnWidthChecked === '1') continue;

            const cs = getComputedStyle(node);
            if (cs.alignSelf === 'flex-end') {
                node.dataset.gnWidthChecked = '1';
                continue;
            }

            const mw = cs.maxWidth;
            const px = (mw && mw.endsWith('px')) ? parseFloat(mw) : 0;

            if (px >= 420 && px <= 1450) {
                setWidthOnNode(node, targetVal);
            } else {
                node.dataset.gnWidthChecked = '1';
            }
        }
    };

    // ==================== 3. 排队提问核心引擎 ====================
    const findNativeInput = () => {
        const selectors = [
            'textarea.query-box-input',
            '.query-box textarea',
            'chat-panel textarea',
            'rich-textarea [contenteditable="true"]',
            'rich-textarea [role="textbox"]',
            '[role="textbox"][contenteditable="true"]',
            'div[contenteditable="true"]',
            'main textarea',
            'textarea'
        ];
        const candidates = [];
        for (const sel of selectors) {
            for (const el of document.querySelectorAll(sel)) {
                if (el.id === 'gn-overlay-input' || el.classList?.contains('ql-clipboard') || isOurUI(el) || !isVisible(el)) continue;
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

    const getButtonMeta = (btn) => {
        const icon = btn.querySelector('mat-icon, .mat-icon');
        const iconMeta = icon
            ? `${icon.getAttribute('data-mat-icon-name') || ''} ${icon.getAttribute('fonticon') || ''} ${icon.textContent || ''}`
            : '';
        return [
            btn.getAttribute('aria-label') || '',
            btn.getAttribute('mattooltip') || '',
            typeof btn.className === 'string' ? btn.className : '',
            btn.textContent || '',
            iconMeta
        ].join(' ');
    };

    const isStopButton = (btn) => /stop|stop_circle|stop-button|stop-icon|停止生成|停止回答|停止/i.test(getButtonMeta(btn));

    const isNonSubmitButton = (btn) =>
        isStopButton(btn) ||
        /mic|microphone|麦克风|语音|upload|attach|add_circle|add_photo|image|工具|tools|menu|more_vert|expand|arrow_drop/i.test(getButtonMeta(btn));

    const findSubmitButton = (composerRoot) => {
        if (!composerRoot) return null;
        const selectors = [
            'button.submit-button',
            'button.send-button',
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
            if (btn && !isOurUI(btn) && isVisible(btn) && !isStopButton(btn)) return btn;
        }
        const visibleBtns = Array.from(composerRoot.querySelectorAll('button'))
            .filter(b => !isOurUI(b) && isVisible(b) && !isNonSubmitButton(b));
        for (const b of visibleBtns) {
            if (/arrow_upward|send|north/i.test(getButtonMeta(b))) return b;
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
            if ((!ok || el.textContent.trim() !== value.trim()) && value === '') {
                try { document.execCommand('delete', false); } catch (_) {}
            }
            if (el.textContent.trim() !== value.trim()) {
                el.textContent = value;
                try {
                    el.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, data: value, inputType: 'insertText' }));
                } catch (_) {
                    el.dispatchEvent(new Event('input', { bubbles: true }));
                }
            }
        }
    };

    const isNativeInputLocked = (inputEl) => {
        if (!inputEl) return false;
        return Boolean(
            inputEl.disabled ||
            inputEl.readOnly ||
            inputEl.getAttribute('aria-disabled') === 'true' ||
            inputEl.getAttribute('contenteditable') === 'false'
        );
    };

    const isNotebookBusy = (inputEl, composerRoot) => {
        if (!inputEl) return true;
        if (isNativeInputLocked(inputEl)) return true;

        if (composerRoot) {
            for (const btn of composerRoot.querySelectorAll('button')) {
                if (!isVisible(btn) || isOurUI(btn)) continue;
                if (isStopButton(btn)) return true;
            }
        }

        const chatCol = findChatColumn() || document.body;
        for (const sel of [
            '[role="progressbar"]', 'mat-progress-bar', 'mat-spinner', '.mat-mdc-progress-spinner',
            '[aria-busy="true"]', '.avatar_spinner_animation', 'model-response .pending', '.response-streaming'
        ]) {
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
        if (!container || (container === observedRoot && container.isConnected)) return;
        if (chatObserver) chatObserver.disconnect();
        observedRoot = container;
        chatObserver = new MutationObserver((mutations) => {
            const inputEl = findNativeInput();
            const composer = findComposerRoot(inputEl);
            let sawLayoutAdd = false;
            let sawContentChange = false;
            for (const m of mutations) {
                const target = m.target instanceof Element ? m.target : m.target?.parentElement;
                if (!target || isOurUI(target)) continue;
                if (composer && composer.contains(target)) continue;
                if (target.closest('mat-ripple, .mat-ripple')) continue;
                if (m.type === 'childList' && m.addedNodes.length > 0) sawLayoutAdd = true;
                sawContentChange = true;
            }
            if (sawLayoutAdd) layoutDirty = true;
            if (sawContentChange) {
                lastChatMutationAt = Date.now();
                if (inFlight && Date.now() - sentAt > 400) sawNewChatMutation = true;
            }
        });
        chatObserver.observe(container, { childList: true, subtree: true, characterData: true });
    };

    let isProgrammaticSendClick = false;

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
                if (isNotebookBusy(inputEl, composerRoot)) {
                    setNativeInputValue(inputEl, '');
                    return;
                }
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
                isProgrammaticSendClick = true;
                try {
                    btn.click();
                } finally {
                    isProgrammaticSendClick = false;
                }
                renderUI();
                setTimeout(syncBusyOverlay, 120);
            } finally {
                sendAttemptLock = false;
            }
        }, 240);
    };

    const syncNotebookScope = () => {
        const nextKey = getNotebookKey();
        if (nextKey === activeNotebookKey) return;

        // Gemini 新建对话发出首条后，URL 会从 /app 变为 /app/<chatId>，此时保留进行中的队列与状态
        if (IS_GEMINI_SITE && isFreshGeminiScope(activeNotebookKey) && nextKey.startsWith('gem_') &&
            (inFlight || isAutoRunning || queue.length > 0)) {
            const prevStorageKey = `${QUEUE_KEY}_${activeNotebookKey}`;
            activeNotebookKey = nextKey;
            saveQueue();
            try { localStorage.removeItem(prevStorageKey); } catch (_) {}
            layoutDirty = true;
            renderUI();
            applyLayoutScan(true);
            return;
        }

        activeNotebookKey = nextKey;
        queue = loadQueueForCurrentNotebook();
        inFlight = false;
        currentQuestion = '';
        diagHint = '';
        isAutoRunning = false;
        isDrawerOpen = false;
        sentAt = 0;
        lastChatMutationAt = 0;
        sawNewChatMutation = false;
        sendAttemptLock = false;
        observedRoot = null;
        lastObservedChatEl = null;
        layoutDirty = true;
        lastWidthStateKey = '';
        if (ui?.overlayInput) ui.overlayInput.value = '';
        renderUI();
        applyLayoutScan(true);
    };

    window.addEventListener('popstate', syncNotebookScope);
    window.addEventListener('storage', (e) => {
        if (e.key === CFG_KEY) {
            cfg = loadCfg();
            syncStyles();
            applyLayoutScan(true);
            renderUI({ popover: isSettingsOpen });
        } else if (e.key === getQueueStorageKey()) {
            queue = loadQueueForCurrentNotebook();
            renderUI();
        }
    });

    const enqueueSingleFromNative = (nativeInput) => {
        const val = getInputText(nativeInput).trim();
        if (!val) return false;
        setNativeInputValue(nativeInput, '');
        queue.push(val);
        saveQueue();
        isAutoRunning = true;
        renderUI();
        return true;
    };

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            if (isSettingsOpen) {
                isSettingsOpen = false;
                renderUI({ popover: true });
                return;
            }
            if (isDrawerOpen && isOurUI(document.activeElement)) {
                isDrawerOpen = false;
                renderUI();
                return;
            }
        }

        if (e.altKey && (e.key === 'q' || e.key === 'Q')) {
            if (queue.length > 0 || inFlight) {
                e.preventDefault();
                isSettingsOpen = false;
                isDrawerOpen = !isDrawerOpen;
                renderUI({ popover: true });
            }
            return;
        }

        if (e.key !== 'Enter' || e.shiftKey || e.altKey || e.isComposing || e.keyCode === 229) return;
        const target = e.target instanceof Element ? e.target : null;
        if (!target || isOurUI(target)) return;

        const nativeInput = findNativeInput();
        if (!nativeInput || (target !== nativeInput && !nativeInput.contains(target))) return;

        const composerRoot = findComposerRoot(nativeInput);
        const isModEnter = e.metaKey || e.ctrlKey;
        const hasQueueOrBusy = inFlight || queue.length > 0 || isNotebookBusy(nativeInput, composerRoot);

        // 空闲且队列为空时：普通 Enter 走原生发送；Cmd/Ctrl+Enter 或有队列/忙时均入队
        if (!hasQueueOrBusy && !isModEnter) {
            setTimeout(syncBusyOverlay, 120);
            return;
        }

        const val = getInputText(nativeInput).trim();
        if (!val) return;

        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();

        if (enqueueSingleFromNative(nativeInput) && !hasQueueOrBusy) {
            trySendNext();
        }
    }, true);

    // 若队列非空时用户鼠标点击原生发送按钮，也按顺序追加到队尾而非抢发
    document.addEventListener('click', (e) => {
        if (isProgrammaticSendClick) return;
        if (queue.length === 0 && !inFlight) return;
        const target = e.target instanceof Element ? e.target : null;
        if (!target || isOurUI(target)) return;
        const nativeInput = findNativeInput();
        const composerRoot = findComposerRoot(nativeInput);
        if (!nativeInput || !composerRoot) return;
        const submitBtn = findSubmitButton(composerRoot);
        if (!submitBtn || !submitBtn.contains(target)) return;
        if (isNotebookBusy(nativeInput, composerRoot)) return;
        if (!getInputText(nativeInput).trim()) return;

        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        enqueueSingleFromNative(nativeInput);
    }, true);

    setInterval(() => {
        syncNotebookScope();
        ensureChatObserver();
        syncBusyOverlay();
        if (!isAutoRunning) return;

        const inputEl = findNativeInput();
        const composerRoot = findComposerRoot(inputEl);

        if (inFlight) {
            const now = Date.now();
            const elapsed = now - sentAt;
            const quietMs = now - lastChatMutationAt;
            const busy = isNotebookBusy(inputEl, composerRoot);

            // 点击提交后若输入框仍原样保留且未触发忙状态或对话变化，自动放回队首重试，防止丢题
            if (!busy && !sawNewChatMutation && elapsed >= 700 && elapsed <= 2500 &&
                currentQuestion && getInputText(inputEl).trim() === currentQuestion.trim()) {
                queue.unshift(currentQuestion);
                saveQueue();
                setNativeInputValue(inputEl, '');
                inFlight = false;
                currentQuestion = '';
                diagHint = '发送未触发，等待重试';
                renderUI();
                return;
            }

            const settled = !busy && (
                (sawNewChatMutation && elapsed >= 1800 && quietMs >= 1400) ||
                (!sawNewChatMutation && elapsed >= 12000 && quietMs >= 2500)
            );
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

    // ==================== 3.5 Gemini 默认高思考锁定 ====================
    let thinkingSwitchLock = false;
    let isProgrammaticModeClick = false;
    let userOverrodeThinking = false;
    let unsupportedThinkingMode = '';
    let lastObservedPrimaryMode = '';
    let lastThinkingAttemptAt = 0;
    let lastUserInputAt = 0;

    const getGeminiModeButton = () => document.querySelector('button[data-test-id="bard-mode-menu-button"]');

    const readGeminiModeState = (btn) => {
        const primary = btn.querySelector('.picker-primary-text')?.textContent?.trim() || '';
        const secondary = btn.querySelector('.picker-secondary-text')?.textContent?.trim() || '';
        return {
            primary,
            secondary,
            isAuto: /^(自动|Auto)$/i.test(primary),
            isHigh: /^(高|High)$/i.test(secondary)
        };
    };

    const isHighThinkingMenuItem = (el) => {
        const t = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
        if (/^(?:高|High)(?=\s|$)/i.test(t)) return true;
        const jslog = el.getAttribute('jslog') || '';
        const m = jslog.match(/BardVeMetadataKey:([A-Za-z0-9+/=_-]+)/);
        if (!m) return false;
        try {
            const decoded = atob(m[1].replace(/-/g, '+').replace(/_/g, '/'));
            return /,\s*2\s*,\s*3\s*\]/.test(decoded);
        } catch (_) {
            return false;
        }
    };

    const dispatchGeminiMenuClick = (el) => {
        const r = el.getBoundingClientRect();
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        const opts = { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y, button: 0, buttons: 1 };
        el.dispatchEvent(new PointerEvent('pointerdown', opts));
        el.dispatchEvent(new MouseEvent('mousedown', opts));
        el.dispatchEvent(new PointerEvent('pointerup', { ...opts, buttons: 0 }));
        el.dispatchEvent(new MouseEvent('mouseup', { ...opts, buttons: 0 }));
        el.dispatchEvent(new MouseEvent('click', { ...opts, buttons: 0 }));
    };

    const waitForGeminiEl = (getter, timeoutMs = 480) => new Promise((resolve) => {
        const first = getter();
        if (first) { resolve(first); return; }
        const deadline = Date.now() + timeoutMs;
        const tick = () => {
            const found = getter();
            if (found) { resolve(found); return; }
            if (Date.now() >= deadline) { resolve(null); return; }
            setTimeout(tick, 16);
        };
        setTimeout(tick, 16);
    });

    const handleManualThinkingChoice = (target) => {
        if (!target || isProgrammaticModeClick) return;
        const item = target.closest('gem-menu-item[role="menuitemradio"]');
        if (!item) return;
        const menu = item.closest('gem-menu[role="menu"]');
        if (!menu) return;

        if (menu.getAttribute('data-test-id') === 'gem-mode-menu') {
            const txt = (item.innerText || item.textContent || '').replace(/\s+/g, ' ').trim();
            if (/^(?:自动|Auto)(?=\s|$)/i.test(txt)) {
                userOverrodeThinking = false;
            }
            return;
        }

        const isSubThinking = Boolean(
            menu.id && document.querySelector(`gem-menu-item[value="thinking_level"][aria-controls="${menu.id}"]`)
        );
        if (isSubThinking) {
            userOverrodeThinking = !isHighThinkingMenuItem(item);
        }
    };

    if (IS_GEMINI_SITE) {
        document.addEventListener('pointerdown', (e) => {
            const target = e.target instanceof Element ? e.target : null;
            handleManualThinkingChoice(target);
        }, true);

        document.addEventListener('keydown', (e) => {
            const target = e.target instanceof Element ? e.target : null;
            if (target && !isOurUI(target) && (target.isContentEditable || target.tagName === 'TEXTAREA' || target.tagName === 'INPUT')) {
                lastUserInputAt = Date.now();
            }
            if ((e.key === 'Enter' || e.key === ' ') && target) {
                handleManualThinkingChoice(target);
            }
        }, true);
    }

    const ensureGeminiHighThinking = async (reason = 'auto') => {
        if (!IS_GEMINI_SITE || !cfg.highThinking || thinkingSwitchLock) return;
        const btn = getGeminiModeButton();
        if (!btn || !isVisible(btn)) return;

        const state = readGeminiModeState(btn);
        const prevPrimary = lastObservedPrimaryMode;
        if (state.primary) lastObservedPrimaryMode = state.primary;

        if (/^(自动|Auto)$/i.test(prevPrimary) && state.primary && !state.isAuto) {
            userOverrodeThinking = false;
        }
        if (prevPrimary && state.primary && prevPrimary !== state.primary) {
            unsupportedThinkingMode = '';
        }

        if (userOverrodeThinking || state.isHigh || state.isAuto) return;
        if (state.primary && state.primary === unsupportedThinkingMode && reason !== 'toggle') return;

        if (btn.getAttribute('aria-expanded') === 'true' || document.querySelector('gem-menu[data-test-id="gem-mode-menu"]')) {
            return;
        }
        const now = Date.now();
        if (reason !== 'toggle' && now - lastUserInputAt < 900) return;
        if (reason !== 'toggle' && now - lastThinkingAttemptAt < 1800) return;

        lastThinkingAttemptAt = now;
        thinkingSwitchLock = true;
        let selectedHigh = false;
        const prevActive = document.activeElement instanceof HTMLElement ? document.activeElement : null;

        document.documentElement.classList.add('gn-silent-mode-switch');
        isProgrammaticModeClick = true;
        try {
            dispatchGeminiMenuClick(btn);
            const modeMenu = await waitForGeminiEl(() => document.querySelector('gem-menu[data-test-id="gem-mode-menu"]'), 500);
            if (!modeMenu) return;

            const tlItem = modeMenu.querySelector('gem-menu-item[value="thinking_level"]');
            if (!tlItem) {
                if (state.primary && modeMenu.querySelector('gem-menu-item')) {
                    unsupportedThinkingMode = state.primary;
                }
                return;
            }

            dispatchGeminiMenuClick(tlItem);
            const subId = tlItem.getAttribute('aria-controls');
            const subMenu = await waitForGeminiEl(() => (
                (subId ? document.getElementById(subId) : null) ||
                document.querySelector('gem-menu[role="menu"]:not([data-test-id="gem-mode-menu"])')
            ), 500);
            if (!subMenu) return;

            const items = Array.from(subMenu.querySelectorAll('gem-menu-item[role="menuitemradio"]'));
            const highItem = items.find(isHighThinkingMenuItem) || items[items.length - 1];
            if (!highItem || highItem.getAttribute('aria-disabled') === 'true') {
                if (state.primary) unsupportedThinkingMode = state.primary;
                return;
            }

            dispatchGeminiMenuClick(highItem);
            selectedHigh = Boolean(await waitForGeminiEl(() => {
                const s = readGeminiModeState(btn);
                return s.isHigh && btn.getAttribute('aria-expanded') !== 'true';
            }, 480));
            unsupportedThinkingMode = '';
        } finally {
            if (!selectedHigh && btn.getAttribute('aria-expanded') === 'true') {
                dispatchGeminiMenuClick(btn);
            }
            isProgrammaticModeClick = false;
            document.documentElement.classList.remove('gn-silent-mode-switch');
            if (prevActive && prevActive.isConnected && prevActive !== document.body &&
                !prevActive.closest('gem-menu') && document.activeElement !== prevActive) {
                try { prevActive.focus({ preventScroll: true }); } catch (_) {}
            }
            thinkingSwitchLock = false;
        }
    };

    // ==================== 4. Material 3 极简无感 UI ====================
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
    let uiListenersBound = false;
    let lastDockPosKey = '';
    let lastQueueRenderKey = '';

    const positionDock = () => {
        if (!ui || ui.dock.style.display === 'none') return;
        const { dock } = ui;
        const nativeInput = findNativeInput();
        const composer = findComposerRoot(nativeInput);
        if (composer) {
            const r = composer.getBoundingClientRect();
            if (r.width > 200 && r.top > 100) {
                const width = Math.max(280, Math.min(r.width - 16, 1100));
                const left = Math.round(r.left + (r.width - width) / 2);
                const bottom = Math.round(Math.max(84, window.innerHeight - r.top + 8));
                const posKey = `c:${left}:${width}:${bottom}`;
                if (posKey === lastDockPosKey) return;
                lastDockPosKey = posKey;
                dock.style.transform = 'none';
                dock.style.left = `${left}px`;
                dock.style.width = `${width}px`;
                dock.style.bottom = `${bottom}px`;
                return;
            }
        }
        const fallbackKey = 'fallback';
        if (fallbackKey === lastDockPosKey) return;
        lastDockPosKey = fallbackKey;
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
        const resetBtn = el('button', {}, '重置');
        resetBtn.className = 'gn-ghost-btn';
        resetBtn.onclick = () => {
            cfg = Object.assign({}, DEFAULT_CFG);
            saveCfg();
            userOverrodeThinking = false;
            unsupportedThinkingMode = '';
            applyLayoutScan(true);
            ensureGeminiHighThinking('toggle');
            renderUI({ popover: true });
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
            cfg.wide = v; saveCfg(); applyLayoutScan(true); renderUI({ popover: true });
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

            // 拖动滑块时只更新已标记容器的宽度，不重绘弹窗DOM，保证丝滑
            slider.oninput = () => {
                cfg.widthPct = Number(slider.value);
                pctLabel.textContent = `${cfg.widthPct}%`;
                applyWidthOnly(findChatColumn(), false);
            };
            slider.onchange = () => {
                saveCfg();
                lastDockPosKey = '';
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
                saveCfg(); syncStyles(); renderUI({ popover: true });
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
            (k) => { cfg.lineSpacing = k; saveCfg(); syncStyles(); renderUI({ popover: true }); }
        )));

        // 4. 正文字体
        popover.appendChild(mkRow('正文字体', '', mkSegGroup(
            [['sans', '黑体'], ['serif', '书卷宋体']],
            cfg.fontFamily,
            (k) => { cfg.fontFamily = k; saveCfg(); syncStyles(); renderUI({ popover: true }); }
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
                renderUI({ popover: true });
            };
            swatchBox.appendChild(dot);
        }
        popover.appendChild(mkRow('阅读底色', '', swatchBox));

        popover.appendChild(el('div', { height: '1px', background: T.border, margin: '6px 0' }));

        // 6. 防跳底开关
        popover.appendChild(mkRow('禁止自动跳底', '点击引用编号时自动临时放行', createSwitch(cfg.scrollLock, (v) => {
            cfg.scrollLock = v; saveCfg(); syncStyles(); renderUI({ popover: true });
        }, T)));

        if (IS_GEMINI_SITE) {
            popover.appendChild(mkRow('默认高思考 (High)', '刷新或切回模型时自动锁定最高深度', createSwitch(cfg.highThinking, (v) => {
                cfg.highThinking = v; saveCfg();
                if (v) {
                    userOverrodeThinking = false;
                    unsupportedThinkingMode = '';
                    ensureGeminiHighThinking('toggle');
                }
                renderUI({ popover: true });
            }, T)));
        }
    };

    const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
    const SHORTCUT_LABEL = IS_MAC ? '⌘+↵ 入队' : 'Ctrl+↵ 入队';

    const resolveOpaqueBg = (node, fallback) => {
        let cur = node;
        while (cur && cur !== document.documentElement) {
            const bg = getComputedStyle(cur).backgroundColor;
            const m = bg && bg.match(/[\d.]+/g);
            if (m && m.length >= 3 && (m.length < 4 || parseFloat(m[3]) > 0.05)) {
                return bg;
            }
            cur = cur.parentElement;
        }
        return fallback;
    };

    const syncBusyOverlay = () => {
        if (!ui) return;
        const { busyOverlay, overlayInput, overlayHintBtn } = ui;
        const inputEl = findNativeInput();
        if (!inputEl) {
            busyOverlay.style.display = 'none';
            return;
        }
        const locked = isNativeInputLocked(inputEl);
        const hasDraft = overlayInput.value.trim().length > 0;
        if (!locked && !hasDraft) {
            busyOverlay.style.display = 'none';
            return;
        }

        const r = inputEl.getBoundingClientRect();
        if (r.width < 80 || r.height < 16) {
            busyOverlay.style.display = 'none';
            return;
        }

        const T = getTheme();
        const cs = getComputedStyle(inputEl);
        const bg = resolveOpaqueBg(inputEl, T.surface);

        busyOverlay.style.display = 'flex';
        busyOverlay.style.left = `${Math.round(r.left)}px`;
        busyOverlay.style.top = `${Math.round(r.top)}px`;
        busyOverlay.style.width = `${Math.round(r.width)}px`;
        busyOverlay.style.height = `${Math.round(Math.max(r.height, 40))}px`;
        busyOverlay.style.background = bg;
        busyOverlay.style.borderRadius = cs.borderRadius && cs.borderRadius !== '0px' ? cs.borderRadius : '8px';

        overlayInput.style.fontSize = cs.fontSize || `${cfg.fontSize}px`;
        overlayInput.style.lineHeight = cs.lineHeight || '1.5';
        overlayInput.style.fontFamily = cs.fontFamily || 'inherit';
        overlayInput.style.color = T.text;
        overlayInput.style.paddingTop = cs.paddingTop || '6px';
        overlayInput.style.paddingBottom = cs.paddingBottom || '6px';
        overlayInput.style.paddingLeft = cs.paddingLeft || '4px';
        overlayInput.placeholder = locked
            ? `AI 回答中，可继续输入下一题（${SHORTCUT_LABEL}）`
            : `回答已完成，按 ${SHORTCUT_LABEL} 发送或加入队列`;

        if (hasDraft) {
            overlayHintBtn.style.background = T.accentBg;
            overlayHintBtn.style.color = T.accent;
            overlayHintBtn.style.opacity = '1';
            overlayHintBtn.style.pointerEvents = 'auto';
        } else {
            overlayHintBtn.style.background = 'transparent';
            overlayHintBtn.style.color = T.subtext;
            overlayHintBtn.style.opacity = '0.78';
            overlayHintBtn.style.pointerEvents = 'none';
        }
    };

    const renderQueueList = (T) => {
        if (!ui) return;
        const { queueList, overlayInput } = ui;
        const showList = isDrawerOpen && queue.length > 0;
        const renderKey = `${showList}|${T.bg}|${JSON.stringify(queue)}`;
        if (renderKey === lastQueueRenderKey) return;
        lastQueueRenderKey = renderKey;

        queueList.style.display = showList ? 'block' : 'none';
        if (!showList) {
            queueList.replaceChildren();
            return;
        }

        queueList.replaceChildren();
        queue.forEach((q, idx) => {
            const row = el('div', {});
            row.className = 'gn-q-row';

            row.appendChild(el('span', { color: T.subtext, fontSize: '11.5px', minWidth: '16px' }, `${idx + 1}.`));
            const txt = el('span', { flex: '1', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, q);
            txt.title = q;
            row.appendChild(txt);

            const actions = el('div', {});
            actions.className = 'gn-q-actions';
            const mkTiny = (label, title, fn) => {
                const b = el('button', {}, label);
                b.className = 'gn-tiny-btn';
                if (title) b.title = title;
                b.onclick = fn;
                return b;
            };
            if (idx > 0) actions.appendChild(mkTiny('↑', '上移', () => {
                [queue[idx - 1], queue[idx]] = [queue[idx], queue[idx - 1]];
                saveQueue(); renderUI();
            }));
            if (idx < queue.length - 1) actions.appendChild(mkTiny('↓', '下移', () => {
                [queue[idx + 1], queue[idx]] = [queue[idx], queue[idx + 1]];
                saveQueue(); renderUI();
            }));
            actions.appendChild(mkTiny('编辑', '移回输入框编辑', () => {
                queue.splice(idx, 1);
                saveQueue();
                const nativeInput = findNativeInput();
                const locked = !nativeInput || isNativeInputLocked(nativeInput) || ui.busyOverlay.style.display !== 'none';
                if (locked) {
                    const existing = overlayInput.value.trim();
                    overlayInput.value = existing ? `${existing}\n${q}` : q;
                    renderUI();
                    syncBusyOverlay();
                    overlayInput.focus({ preventScroll: true });
                } else {
                    const existing = getInputText(nativeInput).trim();
                    setNativeInputValue(nativeInput, existing ? `${existing}\n${q}` : q);
                    renderUI();
                }
            }));
            actions.appendChild(mkTiny('删除', '移除该条', () => {
                queue.splice(idx, 1); saveQueue(); renderUI();
            }));
            row.appendChild(actions);
            queueList.appendChild(row);
        });
    };

    const renderUI = (opts = {}) => {
        if (!ui) return;
        syncStyles();
        const T = getTheme();
        const {
            cornerPill, tuneBtn, popover,
            dock, drawerCard, drawerTitle, clearBtn,
            statusBar, statusDot, statusText, nextBtn, toggleRunBtn, drawerToggleBtn
        } = ui;

        cornerPill.style.background = T.bg;
        cornerPill.style.borderColor = T.border;
        cornerPill.style.boxShadow = T.shadow;
        tuneBtn.style.color = isSettingsOpen ? T.accent : T.subtext;

        popover.style.display = isSettingsOpen ? 'flex' : 'none';
        if (isSettingsOpen && opts.popover) {
            renderPopoverContent(popover, T);
        }

        const showDock = queue.length > 0 || inFlight;
        if (!showDock) {
            isDrawerOpen = false;
            dock.style.display = 'none';
            syncBusyOverlay();
            return;
        }

        dock.style.display = 'flex';
        if (queue.length === 0) isDrawerOpen = false;

        // 纯队列清单（无多余输入框）
        const showDrawer = isDrawerOpen && queue.length > 0;
        drawerCard.style.display = showDrawer ? 'flex' : 'none';
        if (showDrawer) {
            drawerCard.style.background = T.bg;
            drawerCard.style.borderColor = T.border;
            drawerCard.style.boxShadow = T.shadow;
            drawerTitle.style.color = T.subtext;
            clearBtn.style.color = T.subtext;
            renderQueueList(T);
        }

        // 局部刷新状态栏
        statusBar.style.background = T.surface;
        statusBar.style.borderColor = T.border;
        statusBar.style.color = T.text;
        statusDot.style.background = inFlight ? '#e37400' : (isAutoRunning ? '#1e8e3e' : T.subtext);

        let msg = '';
        if (inFlight) {
            const p = currentQuestion.length > 22 ? currentQuestion.slice(0, 22) + '…' : currentQuestion;
            msg = `正在回答「${p}」` + (queue.length ? ` · 待发 ${queue.length} 条` : '');
        } else if (diagHint && isAutoRunning) {
            msg = `${diagHint} · 待发 ${queue.length} 条`;
        } else if (isAutoRunning && queue.length > 0) {
            msg = `自动发送中 · 待发 ${queue.length} 条`;
        } else {
            msg = `已暂停 · 还有 ${queue.length} 条排队`;
        }
        statusText.textContent = msg;

        nextBtn.style.display = inFlight ? '' : 'none';
        toggleRunBtn.style.display = (queue.length > 0 || inFlight) ? '' : 'none';
        toggleRunBtn.textContent = isAutoRunning ? '暂停' : '继续';
        drawerToggleBtn.style.display = queue.length > 0 ? '' : 'none';
        drawerToggleBtn.textContent = showDrawer ? '收起' : `清单(${queue.length})`;

        lastDockPosKey = '';
        positionDock();
        syncBusyOverlay();
    };

    const ensureUI = () => {
        syncStyles();
        if (!document.body || document.getElementById('gn-corner-pill')) return;

        // 右下角仅保留极简“排版”入口
        const cornerPill = el('div', {
            position: 'fixed',
            bottom: '76px',
            right: '20px',
            zIndex: '2147483640',
            display: 'flex',
            alignItems: 'center',
            padding: '3px 6px',
            borderRadius: '999px',
            border: '1px solid'
        });
        cornerPill.id = 'gn-corner-pill';

        const tuneBtn = el('button', {});
        tuneBtn.className = 'gn-pill-btn';
        tuneBtn.title = '简悦风阅读排版与防跳底设置';
        tuneBtn.appendChild(svgIcon(['M4 21v-7', 'M4 10V3', 'M12 21v-9', 'M12 8V3', 'M20 21v-5', 'M20 12V3', 'M1 14h6', 'M9 8h6', 'M17 16h6'], 14));
        tuneBtn.appendChild(el('span', {}, '排版'));
        tuneBtn.onclick = (e) => {
            e.stopPropagation();
            isSettingsOpen = !isSettingsOpen;
            renderUI({ popover: true });
        };

        cornerPill.appendChild(tuneBtn);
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
            flexDirection: 'column'
        });
        popover.id = 'gn-settings-popover';
        popover.onclick = (e) => e.stopPropagation();
        document.body.appendChild(popover);

        // 原位透明接管层（仅在原生框被官方禁用或有未发草稿时出现，完全避开停止按钮）
        const busyOverlay = el('div', {
            position: 'fixed',
            zIndex: '2147483635',
            display: 'none',
            alignItems: 'stretch',
            boxSizing: 'border-box',
            overflow: 'hidden'
        });
        busyOverlay.id = 'gn-busy-overlay';

        const overlayInput = el('textarea', {
            flex: '1',
            width: '100%',
            height: '100%',
            boxSizing: 'border-box',
            border: 'none',
            outline: 'none',
            resize: 'none',
            background: 'transparent',
            paddingRight: '92px',
            margin: '0'
        });
        overlayInput.id = 'gn-overlay-input';

        const overlayHintBtn = el('button', {
            position: 'absolute',
            right: '4px',
            bottom: '4px',
            border: 'none',
            borderRadius: '999px',
            padding: '3px 8px',
            fontSize: '11px',
            fontWeight: '500',
            cursor: 'pointer',
            transition: 'background 0.15s, opacity 0.15s'
        }, SHORTCUT_LABEL);
        overlayHintBtn.title = `按 ${SHORTCUT_LABEL} 或点击加入排队`;

        const submitOverlayItem = () => {
            const v = overlayInput.value.trim();
            if (!v) return;
            queue.push(v);
            overlayInput.value = '';
            saveQueue();
            isAutoRunning = true;
            renderUI();
            const curInput = findNativeInput();
            const curComp = findComposerRoot(curInput);
            if (curInput && !inFlight && !isNotebookBusy(curInput, curComp)) {
                trySendNext();
                setTimeout(() => {
                    if (!overlayInput.value.trim() && busyOverlay.style.display === 'none') {
                        findNativeInput()?.focus({ preventScroll: true });
                    }
                }, 30);
            }
        };

        overlayHintBtn.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            submitOverlayItem();
        };
        overlayInput.addEventListener('input', syncBusyOverlay);
        overlayInput.addEventListener('keydown', (e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.isComposing && e.keyCode !== 229) {
                e.preventDefault();
                e.stopPropagation();
                submitOverlayItem();
            }
        });

        busyOverlay.appendChild(overlayInput);
        busyOverlay.appendChild(overlayHintBtn);
        document.body.appendChild(busyOverlay);

        // 轻量队列悬浮条与纯清单
        const dock = el('div', {
            position: 'fixed', zIndex: '2147483640',
            display: 'none', flexDirection: 'column'
        });
        dock.id = 'gn-queue-dock';

        const drawerCard = el('div', {
            border: '1px solid', borderRadius: '14px',
            overflow: 'hidden', display: 'none', flexDirection: 'column',
            marginBottom: '6px'
        });
        const drawerHead = el('div', {
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            padding: '6px 10px 2px', fontSize: '11.5px'
        });
        const drawerTitle = el('span', {}, '待发队列');
        const clearBtn = el('button', {}, '清空');
        clearBtn.className = 'gn-ghost-btn';
        clearBtn.onclick = () => {
            queue = []; diagHint = ''; isDrawerOpen = false; saveQueue(); renderUI();
        };
        drawerHead.appendChild(drawerTitle);
        drawerHead.appendChild(clearBtn);

        const queueList = el('div', { maxHeight: '170px', overflowY: 'auto', padding: '4px 8px 6px', display: 'none' });
        drawerCard.appendChild(drawerHead);
        drawerCard.appendChild(queueList);

        const statusBar = el('div', {
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            gap: '10px', padding: '5px 12px', borderRadius: '999px',
            border: '1px solid', fontSize: '12px'
        });
        const statusLeft = el('div', {
            display: 'flex', alignItems: 'center', gap: '7px',
            flex: '1', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis'
        });
        const statusDot = el('span', {
            width: '7px', height: '7px', borderRadius: '50%', flexShrink: '0'
        });
        const statusText = el('span', { overflow: 'hidden', textOverflow: 'ellipsis' });
        statusLeft.appendChild(statusDot);
        statusLeft.appendChild(statusText);

        const barRight = el('div', { display: 'flex', alignItems: 'center', gap: '4px', flexShrink: '0' });
        const mkLink = (txt, fn) => {
            const b = el('button', {}, txt);
            b.className = 'gn-link-btn';
            b.onclick = fn;
            return b;
        };
        const nextBtn = mkLink('下一条', () => {
            inFlight = false; currentQuestion = ''; diagHint = ''; renderUI();
            if (isAutoRunning && queue.length > 0) trySendNext();
        });
        const toggleRunBtn = mkLink('暂停', () => {
            isAutoRunning = !isAutoRunning; diagHint = ''; renderUI();
        });
        const drawerToggleBtn = mkLink('清单', () => {
            isDrawerOpen = !isDrawerOpen; renderUI();
        });
        barRight.appendChild(nextBtn);
        barRight.appendChild(toggleRunBtn);
        barRight.appendChild(drawerToggleBtn);

        statusBar.appendChild(statusLeft);
        statusBar.appendChild(barRight);
        dock.appendChild(drawerCard);
        dock.appendChild(statusBar);
        document.body.appendChild(dock);

        if (!uiListenersBound) {
            uiListenersBound = true;
            document.addEventListener('click', (e) => {
                const t = e.target instanceof Element ? e.target : null;
                if (isSettingsOpen && t && !t.closest('#gn-settings-popover') && !t.closest('#gn-corner-pill')) {
                    isSettingsOpen = false;
                    renderUI({ popover: true });
                }
            }, true);

            window.addEventListener('resize', () => {
                layoutDirty = true;
                applyLayoutScan(false);
                lastDockPosKey = '';
                positionDock();
                syncBusyOverlay();
            });
        }

        ui = {
            cornerPill,
            tuneBtn,
            popover,
            busyOverlay,
            overlayInput,
            overlayHintBtn,
            dock,
            drawerCard,
            drawerTitle,
            clearBtn,
            queueList,
            statusBar,
            statusDot,
            statusText,
            nextBtn,
            toggleRunBtn,
            drawerToggleBtn
        };
        lastQueueRenderKey = '';
        renderUI({ popover: isSettingsOpen });
        applyLayoutScan(true);
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            ensureUI();
            setTimeout(() => ensureGeminiHighThinking('init'), 350);
        });
    } else {
        ensureUI();
        setTimeout(() => ensureGeminiHighThinking('init'), 350);
    }
    setInterval(() => {
        syncNotebookScope();
        ensureUI();
        ensureGeminiHighThinking('auto');
        if (layoutDirty || !lastObservedChatEl || !lastObservedChatEl.isConnected) {
            applyLayoutScan(false);
        }
        if (ui && ui.dock.style.display !== 'none') {
            positionDock();
        }
        syncBusyOverlay();
    }, 1200);
})(); // ==END==