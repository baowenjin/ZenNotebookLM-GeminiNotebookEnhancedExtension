(() => {
    const { isOurUI, isVisible } = GNUtils;
    const { state } = GNState;

    const isFreshScope = (key) => (
        key === '/' ||
        /^(\/u\/\d+)?\/app\/?$/.test(key) ||
        /^(\/u\/\d+)?\/gem\/[^/?#]+\/?$/.test(key)
    );

    // ==================== Gemini 默认高思考锁定 ====================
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

    const ensureGeminiHighThinking = async (reason = 'auto') => {
        if (!state.cfg.highThinking || thinkingSwitchLock) return;
        const btn = getGeminiModeButton();
        if (!btn || !isVisible(btn)) return;

        const stateInfo = readGeminiModeState(btn);
        const prevPrimary = lastObservedPrimaryMode;
        if (stateInfo.primary) lastObservedPrimaryMode = stateInfo.primary;

        if (/^(自动|Auto)$/i.test(prevPrimary) && stateInfo.primary && !stateInfo.isAuto) {
            userOverrodeThinking = false;
        }
        if (prevPrimary && stateInfo.primary && prevPrimary !== stateInfo.primary) {
            unsupportedThinkingMode = '';
        }

        if (userOverrodeThinking || stateInfo.isHigh || stateInfo.isAuto) return;
        if (stateInfo.primary && stateInfo.primary === unsupportedThinkingMode && reason !== 'toggle') return;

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
                if (stateInfo.primary && modeMenu.querySelector('gem-menu-item')) {
                    unsupportedThinkingMode = stateInfo.primary;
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
                if (stateInfo.primary) unsupportedThinkingMode = stateInfo.primary;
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

    GNState.registerSite({
        id: 'gemini',
        defaultCfg: {
            highThinking: true // 默认锁定高思考等级 (High)
        },
        matches: (loc) => loc.hostname === 'gemini.google.com',
        getScopeKey: (loc) => {
            const p = loc.pathname || 'root';
            const clean = p.replace(/^\/u\/\d+(?=\/|$)/, '');
            const gemApp = clean.match(/^\/app\/([^/?#]+)/);
            if (gemApp) return `gem_${gemApp[1]}`;
            const gemCustom = clean.match(/^\/gem\/[^/?#]+\/([^/?#]+)/);
            if (gemCustom) return `gem_${gemCustom[1]}`;
            return p;
        },
        // 新建对话发出首条后，URL 会从 /app 变为 /app/<chatId>，此时保留进行中的队列与状态
        shouldMigrateScope: (prevKey, nextKey, hasActiveWork) => (
            isFreshScope(prevKey) && nextKey.startsWith('gem_') && hasActiveWork
        ),
        selectors: {
            chatContainers: ['chat-window'],
            messageNodes: ['model-response', 'user-query', 'message-content', '.markdown', 'infinite-scroller'],
            typoTargets: [
                '.message-content',
                'model-response',
                'user-query',
                '.query-text',
                '.response-container-content',
                'rich-textarea .ql-editor'
            ],
            typoInheritContainers: ['.message-content', 'model-response', 'user-query', '.query-text'],
            paragraphGapTargets: [],
            paperBgContainers: ['chat-window', 'infinite-scroller', '.chat-container', '.conversation-container'],
            paperTextTargets: ['.message-content', '.markdown', '.query-text', 'model-response', 'user-query'],
            paperTransparentTargets: ['.message-content'],
            paperBubbleSurfaceTargets: ['.user-query-bubble-with-background'],
            paperInputTargets: ['rich-textarea .ql-editor'],
            paperDarkComposerTargets: ['.input-area-container', 'input-area-v2'],
            widthScanNodes: ['conversation-container', 'input-container', 'response-container', 'chat-window-content'],
            input: ['rich-textarea [contenteditable="true"]', 'rich-textarea [role="textbox"]'],
            submit: ['button.send-button'],
            busy: ['model-response .pending', '.response-streaming']
        },
        extraCss: `
            html.gn-silent-mode-switch .cdk-overlay-pane:has(gem-menu),
            html.gn-silent-mode-switch bard-mode-switcher .cdk-overlay-pane {
                opacity: 0 !important;
                pointer-events: none !important;
                transition: none !important;
            }
        `,
        setup: () => {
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
        },
        onReady: () => {
            setTimeout(() => ensureGeminiHighThinking('init'), 350);
        },
        onTick: () => {
            ensureGeminiHighThinking('auto');
        },
        onReset: () => {
            userOverrodeThinking = false;
            unsupportedThinkingMode = '';
            ensureGeminiHighThinking('toggle');
        },
        renderSettings: ({ popover, mkRow, createSwitch, T, state: st, saveCfg, renderUI }) => {
            popover.appendChild(mkRow('默认高思考 (High)', '刷新或切回模型时自动锁定最高深度', createSwitch(st.cfg.highThinking, (v) => {
                st.cfg.highThinking = v;
                saveCfg();
                if (v) {
                    userOverrodeThinking = false;
                    unsupportedThinkingMode = '';
                    ensureGeminiHighThinking('toggle');
                }
                renderUI({ popover: true });
            }, T)));
        }
    });
})();
