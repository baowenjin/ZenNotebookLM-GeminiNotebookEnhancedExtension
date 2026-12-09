const GNTypography = (() => {
    const { isOurUI } = GNUtils;
    const { state, getSite, hasFeature } = GNState;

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

    const SHARED_TYPO_TARGETS = [
        'p', 'li', 'blockquote', 'td', 'th',
        '[class*="paragraph"]', '[class*="markdown"]', '[role="textbox"]'
    ];
    const SHARED_TYPO_INHERIT = ['.markdown', 'p', 'li', 'blockquote', 'td', 'th'];
    const SHARED_PARAGRAPH_GAP = ['p', 'li'];
    const SHARED_PAPER_TEXT = ['p', 'li', 'h1', 'h2', 'h3', 'h4', 'blockquote', 'td', 'th', 'strong', 'em'];
    const SHARED_PAPER_INPUT = ['[role="textbox"]'];
    const SHARED_PAPER_DARK_COMPOSER = ['form'];
    const SHARED_WIDTH_SCAN = ['div', 'section', 'article', 'form', 'mat-card'];

    const joinScoped = (prefix, items) => items.map(s => `${prefix} ${s}`).join(',\n');

    const isDarkTheme = () => {
        if (state.cfg.paperTheme === 'dark') return true;
        if (state.cfg.paperTheme === 'warm' || state.cfg.paperTheme === 'green' || state.cfg.paperTheme === 'gray') return false;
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
        const sel = getSite().selectors;
        const chatSelector = (sel.chatContainers || []).join(', ');
        if (chatSelector) {
            const explicit = document.querySelector(chatSelector);
            if (explicit) return explicit;
        }

        const inputEl = typeof GNQueue !== 'undefined' ? GNQueue.findNativeInput() : null;
        if (!inputEl) return null;

        const msgSelector = (sel.messageNodes || []).join(', ');
        let cur = inputEl.parentElement;
        let best = null;
        while (cur && cur !== document.body && cur !== document.documentElement) {
            const rect = cur.getBoundingClientRect();
            if (rect.top >= 0 && rect.height > 300 && rect.width > 250) {
                const hasMessages = msgSelector ? Boolean(cur.querySelector(msgSelector)) : false;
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

        const site = getSite();
        const enableTypo = hasFeature('typography');
        const enableScroll = hasFeature('scrollLock');
        const dark = isDarkTheme();
        const styleKey = `${site.id}|${enableTypo}|${enableScroll}|${state.cfg.scrollLock}|${state.cfg.fontSize}|${state.cfg.lineSpacing}|${state.cfg.fontFamily}|${state.cfg.paperTheme}|${dark}`;
        if (style.textContent && styleKey === state.lastStyleKey) return;
        state.lastStyleKey = styleKey;

        const sel = site.selectors;
        const sp = LINE_SPACINGS[state.cfg.lineSpacing] || LINE_SPACINGS.normal;
        const ff = FONT_FAMILIES[state.cfg.fontFamily] || FONT_FAMILIES.sans;
        const pt = PAPER_THEMES[state.cfg.paperTheme] || PAPER_THEMES.auto;
        const T = getTheme();

        const anchorCss = (enableScroll && state.cfg.scrollLock) ? '.gn-chat-col, .gn-chat-col * { overflow-anchor: none !important; }' : '';
        const fontFamilyRule = ff.css ? `font-family: ${ff.css} !important;` : '';
        const nonUiExclude = ':not(button):not(button *):not([role="button"]):not([role="button"] *):not(pre):not(pre *):not(code):not(code *):not(mat-icon):not(.mat-icon):not(.material-icons):not(.material-symbols-outlined):not(.material-symbols-rounded):not(svg):not(svg *):not(.citation-marker):not([class*="citation"]):not([class*="chip"]):not([class*="badge"])';

        const typoTargets = [...SHARED_TYPO_TARGETS, ...(sel.typoTargets || [])];
        const typoInherit = [...SHARED_TYPO_INHERIT, ...(sel.typoInheritContainers || [])];
        const pGapTargets = [...SHARED_PARAGRAPH_GAP, ...(sel.paragraphGapTargets || [])];

        const typoCss = `
            .gn-chat-col {
                --gn-fs: ${state.cfg.fontSize}px;
                --gn-lh: ${sp.lh};
            }
            .gn-chat-col :where(
                ${typoTargets.join(',\n                ')}
            ) {
                font-size: var(--gn-fs) !important;
                line-height: var(--gn-lh) !important;
                ${fontFamilyRule}
            }
            /* 覆盖 Angular / Tailwind 内层 span、div 自带的显式字号与字体（保留按钮、图标、角标、代码块与标题） */
            .gn-chat-col :where(
                ${typoInherit.join(',\n                ')}
            ) :where(div, span, a, strong, em, b, i, u, mark)${nonUiExclude} {
                font-size: inherit !important;
                line-height: inherit !important;
                ${fontFamilyRule}
            }
            .gn-chat-col :where(${pGapTargets.join(', ')}) {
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

        const bgSelectors = ['.gn-chat-col', ...(sel.paperBgContainers || []).map(s => `.gn-chat-col ${s}`)];
        const textTargets = [...SHARED_PAPER_TEXT, ...(sel.paperTextTargets || [])];
        const transparentTargets = sel.paperTransparentTargets || [];
        const bubbleTargets = sel.paperBubbleSurfaceTargets || [];
        const inputTargets = [...SHARED_PAPER_INPUT, ...(sel.paperInputTargets || [])];
        const darkComposerTargets = [...SHARED_PAPER_DARK_COMPOSER, ...(sel.paperDarkComposerTargets || [])];

        const paperCss = pt.bg ? `
            ${bgSelectors.join(',\n            ')} {
                background-color: ${pt.bg} !important;
            }
            ${joinScoped('.gn-chat-col', textTargets)} {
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
            ${transparentTargets.length ? `
                ${joinScoped('.gn-chat-col', transparentTargets)} {
                    background-color: transparent !important;
                }
            ` : ''}
            ${bubbleTargets.length ? `
                ${joinScoped('.gn-chat-col', bubbleTargets)} {
                    background-color: ${pt.surface} !important;
                }
            ` : ''}
            ${joinScoped('.gn-chat-col', inputTargets)} {
                color: ${pt.text} !important;
            }
            ${state.cfg.paperTheme === 'dark' ? `
                ${joinScoped('.gn-chat-col', darkComposerTargets)} {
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

        style.textContent = anchorCss + (enableTypo ? typoCss + paperCss : '') + (site.extraCss || '') + uiCss;
    };

    const setWidthOnNode = (node, targetVal) => {
        if (node.dataset.gnWidened !== '1') {
            node.dataset.gnOrigMw = node.style.maxWidth || '';
            node.dataset.gnOrigMl = node.style.marginLeft || '';
            node.dataset.gnOrigMr = node.style.marginRight || '';
            node.dataset.gnWidened = '1';
        }
        node.style.setProperty('max-width', targetVal, 'important');
        if (state.cfg.widthPct < 98) {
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
        state.lastWidthStateKey = '';
    };

    const applyWidthOnly = (chatCol, forceFullScan = false) => {
        if (!chatCol) return;

        if (!state.cfg.wide) {
            restoreWidenedNodes();
            state.layoutDirty = false;
            return;
        }

        // 用像素精准控制版心宽度，防止多层嵌套百分比连续缩水，并保证滚动条始终贴在最外侧
        const availableW = Math.max(420, chatCol.clientWidth - 28);
        const targetVal = state.cfg.widthPct >= 98
            ? '100%'
            : `${Math.max(400, Math.round(availableW * (state.cfg.widthPct / 100)))}px`;
        const stateKey = `${targetVal}|${state.cfg.widthPct >= 98}|${chatCol.clientWidth}`;

        if (!forceFullScan && !state.layoutDirty && stateKey === state.lastWidthStateKey) return;

        // 仅滑块拖动、无新增 DOM 时，只更新已标记的少量外层容器，跳过全量 getComputedStyle
        if (!forceFullScan && !state.layoutDirty) {
            state.lastWidthStateKey = stateKey;
            chatCol.style.setProperty('max-width', '100%', 'important');
            chatCol.querySelectorAll('[data-gn-widened="1"]').forEach(node => {
                if (!isOurUI(node)) setWidthOnNode(node, targetVal);
            });
            return;
        }

        state.lastWidthStateKey = stateKey;
        state.layoutDirty = false;

        chatCol.style.setProperty('max-width', '100%', 'important');
        const scanSelector = [...SHARED_WIDTH_SCAN, ...(getSite().selectors.widthScanNodes || [])].join(', ');
        const nodes = chatCol.querySelectorAll(scanSelector);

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

    let chatResizeObs = null;

    const applyLayoutScan = (forceWidth = false) => {
        syncStyles();
        if (!hasFeature('typography')) {
            state.layoutDirty = false;
            return;
        }
        const chatCol = findChatColumn();
        if (!chatCol) return;

        if (!chatCol.classList.contains('gn-chat-col')) {
            document.querySelectorAll('.gn-chat-col').forEach(n => n.classList.remove('gn-chat-col'));
            chatCol.classList.add('gn-chat-col');
            state.layoutDirty = true;
        }

        if (typeof ResizeObserver !== 'undefined' && chatCol !== state.lastObservedChatEl) {
            if (chatResizeObs) chatResizeObs.disconnect();
            state.lastObservedChatEl = chatCol;
            chatResizeObs = new ResizeObserver(() => {
                if (state.cfg.wide) applyWidthOnly(chatCol, false);
                if (typeof GNUI !== 'undefined') {
                    GNUI.invalidateDockPosition();
                    GNUI.positionDock();
                    GNUI.syncBusyOverlay();
                }
            });
            chatResizeObs.observe(chatCol);
            state.layoutDirty = true;
        }

        applyWidthOnly(chatCol, forceWidth);
    };

    return {
        PAPER_THEMES,
        LINE_SPACINGS,
        FONT_FAMILIES,
        isDarkTheme,
        getTheme,
        findChatColumn,
        syncStyles,
        applyWidthOnly,
        applyLayoutScan
    };
})();
