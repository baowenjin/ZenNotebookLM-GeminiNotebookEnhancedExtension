const GNQueue = (() => {
    const { isOurUI, isVisible } = GNUtils;
    const {
        CFG_KEY,
        state,
        getSite,
        loadCfg,
        getScopeKey,
        getQueueStorageKey,
        loadQueueForScope,
        saveQueue,
        removeQueueStorage
    } = GNState;
    const { findChatColumn, syncStyles, applyLayoutScan } = GNTypography;

    const SHARED_INPUT_FALLBACK = [
        '[role="textbox"][contenteditable="true"]',
        'div[contenteditable="true"]',
        'main textarea',
        'textarea'
    ];

    const SHARED_SUBMIT_FALLBACK = [
        'button[type="submit"]',
        'button[aria-label*="Submit" i]',
        'button[aria-label*="Send" i]',
        'button[aria-label*="Ask" i]',
        'button[aria-label*="提交"]',
        'button[aria-label*="发送"]',
        'button[aria-label*="提问"]',
        'button[aria-label*="询问"]'
    ];

    const SHARED_BUSY_SELECTORS = [
        '[role="progressbar"]',
        'mat-progress-bar',
        'mat-spinner',
        '.mat-mdc-progress-spinner',
        '[aria-busy="true"]'
    ];

    const findNativeInput = () => {
        const selectors = [...(getSite().selectors.input || []), ...SHARED_INPUT_FALLBACK];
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
        const composerSel = (getSite().selectors.composer || []).join(', ');
        if (composerSel) {
            const explicit = inputEl.closest(composerSel);
            if (explicit) return explicit;
        }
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
        const icon = btn.querySelector('mat-icon, .mat-icon, .material-symbols-outlined, .material-symbols-rounded');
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
        const selectors = [...(getSite().selectors.submit || []), ...SHARED_SUBMIT_FALLBACK];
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

    const isSiteBusy = (inputEl, composerRoot) => {
        if (!inputEl) return true;
        if (isNativeInputLocked(inputEl)) return true;

        if (composerRoot) {
            for (const btn of composerRoot.querySelectorAll('button')) {
                if (!isVisible(btn) || isOurUI(btn)) continue;
                if (isStopButton(btn)) return true;
            }
        }

        const chatCol = findChatColumn() || document.body;
        const busySelectors = [...SHARED_BUSY_SELECTORS, ...(getSite().selectors.busy || [])];
        const roots = (composerRoot && !chatCol.contains(composerRoot)) ? [chatCol, composerRoot] : [chatCol];
        for (const root of roots) {
            for (const sel of busySelectors) {
                for (const n of root.querySelectorAll(sel)) {
                    if (!isOurUI(n) && isVisible(n)) return true;
                }
            }
        }
        return Boolean(getSite().isBusy?.(inputEl, composerRoot));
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
            if (sawLayoutAdd) state.layoutDirty = true;
            if (sawContentChange) {
                state.lastChatMutationAt = Date.now();
                if (state.inFlight && Date.now() - state.sentAt > 400) state.sawNewChatMutation = true;
            }
        });
        chatObserver.observe(container, { childList: true, subtree: true, characterData: true });
    };

    let isProgrammaticSendClick = false;

    const trySendNext = () => {
        if (state.sendAttemptLock || state.inFlight || state.queue.length === 0) return;

        const inputEl = findNativeInput();
        if (!inputEl) {
            state.diagHint = '未找到网页输入框';
            GNUI.renderUI();
            return;
        }
        const composerRoot = findComposerRoot(inputEl);
        if (isSiteBusy(inputEl, composerRoot)) {
            state.diagHint = '';
            return;
        }
        if (getInputText(inputEl).trim().length > 0) {
            state.diagHint = '原生框内有草稿，暂不发送';
            GNUI.renderUI();
            return;
        }

        state.sendAttemptLock = true;
        const nextQ = state.queue[0];
        setNativeInputValue(inputEl, nextQ);

        setTimeout(() => {
            try {
                if (isSiteBusy(inputEl, composerRoot)) {
                    setNativeInputValue(inputEl, '');
                    return;
                }
                const btn = findSubmitButton(composerRoot);
                if (!btn) {
                    state.diagHint = '未找到发送按钮';
                    setNativeInputValue(inputEl, '');
                    GNUI.renderUI();
                    return;
                }
                if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') {
                    inputEl.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: ' ' }));
                    if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') {
                        state.diagHint = '发送按钮处于禁用状态';
                        setNativeInputValue(inputEl, '');
                        GNUI.renderUI();
                        return;
                    }
                }

                state.diagHint = '';
                state.queue.shift();
                saveQueue();
                state.currentQuestion = nextQ;
                state.inFlight = true;
                state.sentAt = Date.now();
                state.lastChatMutationAt = Date.now();
                state.sawNewChatMutation = false;
                isProgrammaticSendClick = true;
                try {
                    btn.click();
                } finally {
                    isProgrammaticSendClick = false;
                }
                GNUI.renderUI();
                setTimeout(() => GNUI.syncBusyOverlay(), 120);
            } finally {
                state.sendAttemptLock = false;
            }
        }, 240);
    };

    const syncScope = () => {
        const nextKey = getScopeKey();
        if (nextKey === state.activeScopeKey) return;

        const site = getSite();
        const hasActiveWork = state.inFlight || state.isAutoRunning || state.queue.length > 0;
        if (site.shouldMigrateScope && site.shouldMigrateScope(state.activeScopeKey, nextKey, hasActiveWork)) {
            const prevKey = state.activeScopeKey;
            state.activeScopeKey = nextKey;
            saveQueue();
            removeQueueStorage(prevKey);
            state.layoutDirty = true;
            GNUI.renderUI();
            applyLayoutScan(true);
            return;
        }

        state.activeScopeKey = nextKey;
        state.queue = loadQueueForScope(nextKey);
        state.inFlight = false;
        state.currentQuestion = '';
        state.diagHint = '';
        state.isAutoRunning = false;
        state.isDrawerOpen = false;
        state.sentAt = 0;
        state.lastChatMutationAt = 0;
        state.sawNewChatMutation = false;
        state.sendAttemptLock = false;
        observedRoot = null;
        state.lastObservedChatEl = null;
        state.layoutDirty = true;
        state.lastWidthStateKey = '';
        if (state.ui?.overlayInput) state.ui.overlayInput.value = '';
        GNUI.renderUI();
        applyLayoutScan(true);
    };

    const enqueueSingleFromNative = (nativeInput) => {
        const val = getInputText(nativeInput).trim();
        if (!val) return false;
        setNativeInputValue(nativeInput, '');
        state.queue.push(val);
        saveQueue();
        state.isAutoRunning = true;
        GNUI.renderUI();
        return true;
    };

    const tick = () => {
        syncScope();
        ensureChatObserver();
        GNUI.syncBusyOverlay();
        if (!state.isAutoRunning) return;

        const inputEl = findNativeInput();
        const composerRoot = findComposerRoot(inputEl);

        if (state.inFlight) {
            const now = Date.now();
            const elapsed = now - state.sentAt;
            const quietMs = now - state.lastChatMutationAt;
            const busy = isSiteBusy(inputEl, composerRoot);

            // 点击提交后若输入框仍原样保留且未触发忙状态或对话变化，自动放回队首重试，防止丢题
            if (!busy && !state.sawNewChatMutation && elapsed >= 700 && elapsed <= 2500 &&
                state.currentQuestion && getInputText(inputEl).trim() === state.currentQuestion.trim()) {
                state.queue.unshift(state.currentQuestion);
                saveQueue();
                setNativeInputValue(inputEl, '');
                state.inFlight = false;
                state.currentQuestion = '';
                state.diagHint = '发送未触发，等待重试';
                GNUI.renderUI();
                return;
            }

            const settled = !busy && (
                (state.sawNewChatMutation && elapsed >= 1800 && quietMs >= 1400) ||
                (!state.sawNewChatMutation && elapsed >= 12000 && quietMs >= 2500)
            );
            if (settled) {
                state.inFlight = false;
                state.currentQuestion = '';
                state.diagHint = '';
                GNUI.renderUI();
                if (state.queue.length === 0) {
                    state.isAutoRunning = false;
                    GNUI.renderUI();
                } else {
                    setTimeout(trySendNext, 600);
                }
            }
        } else if (state.queue.length > 0) {
            if (Date.now() - state.lastChatMutationAt >= 1200) trySendNext();
        } else {
            state.isAutoRunning = false;
            state.diagHint = '';
            GNUI.renderUI();
        }
    };

    const init = () => {
        window.addEventListener('popstate', syncScope);
        window.addEventListener('storage', (e) => {
            if (e.key === CFG_KEY) {
                state.cfg = loadCfg();
                syncStyles();
                applyLayoutScan(true);
                GNUI.renderUI({ popover: state.isSettingsOpen });
            } else if (e.key === getQueueStorageKey(state.activeScopeKey)) {
                state.queue = loadQueueForScope(state.activeScopeKey);
                GNUI.renderUI();
            }
        });

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                if (state.isSettingsOpen) {
                    state.isSettingsOpen = false;
                    GNUI.renderUI({ popover: true });
                    return;
                }
                if (state.isDrawerOpen && isOurUI(document.activeElement)) {
                    state.isDrawerOpen = false;
                    GNUI.renderUI();
                    return;
                }
            }

            if (e.altKey && (e.key === 'q' || e.key === 'Q')) {
                if (state.queue.length > 0 || state.inFlight) {
                    e.preventDefault();
                    state.isSettingsOpen = false;
                    state.isDrawerOpen = !state.isDrawerOpen;
                    GNUI.renderUI({ popover: true });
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
            if (!isModEnter && getSite().plainEnterSubmits === false) return;

            const hasQueueOrBusy = state.inFlight || state.queue.length > 0 || isSiteBusy(nativeInput, composerRoot);

            // 统一只用 Cmd/Ctrl+Enter 入队；普通 Enter 在 Enter 发送型站点空闲时走原生，忙/排队时仅拦住防插队
            if (!isModEnter) {
                if (!hasQueueOrBusy) {
                    setTimeout(() => GNUI.syncBusyOverlay(), 120);
                } else {
                    e.preventDefault();
                    e.stopPropagation();
                    e.stopImmediatePropagation();
                }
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
            if (state.queue.length === 0 && !state.inFlight) return;
            const target = e.target instanceof Element ? e.target : null;
            if (!target || isOurUI(target)) return;
            const nativeInput = findNativeInput();
            const composerRoot = findComposerRoot(nativeInput);
            if (!nativeInput || !composerRoot) return;
            const submitBtn = findSubmitButton(composerRoot);
            if (!submitBtn || !submitBtn.contains(target)) return;
            if (isSiteBusy(nativeInput, composerRoot)) return;
            if (!getInputText(nativeInput).trim()) return;

            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            enqueueSingleFromNative(nativeInput);
        }, true);
    };

    return {
        findNativeInput,
        findComposerRoot,
        findSubmitButton,
        getInputText,
        setNativeInputValue,
        isNativeInputLocked,
        isSiteBusy,
        trySendNext,
        syncScope,
        tick,
        init
    };
})();
