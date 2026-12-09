const GNUI = (() => {
    const { SHORTCUT_LABEL, el, svgIcon, createSwitch, resolveOpaqueBg } = GNUtils;
    const { state, getSite, hasFeature, getDefaultCfg, saveCfg, saveQueue } = GNState;
    const { PAPER_THEMES, getTheme, findChatColumn, syncStyles, applyWidthOnly, applyLayoutScan } = GNTypography;
    const {
        findNativeInput,
        findComposerRoot,
        getInputText,
        setNativeInputValue,
        isNativeInputLocked,
        isSiteBusy,
        trySendNext
    } = GNQueue;

    let uiListenersBound = false;
    let lastDockPosKey = '';
    let lastQueueRenderKey = '';

    const invalidateDockPosition = () => {
        lastDockPosKey = '';
    };

    const positionDock = () => {
        const ui = state.ui;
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

        const site = getSite();

        // 顶部标题 + 一键重置
        const head = el('div', {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '2px 4px 8px',
            borderBottom: `1px solid ${T.border}`,
            marginBottom: '6px'
        });
        head.appendChild(el('span', { fontSize: '13px', fontWeight: '600', color: T.text }, '排版与阅读'));
        const resetBtn = el('button', {}, '重置');
        resetBtn.className = 'gn-ghost-btn';
        resetBtn.onclick = () => {
            state.cfg = getDefaultCfg();
            saveCfg();
            applyLayoutScan(true);
            site.onReset?.();
            renderUI({ popover: true });
        };
        head.appendChild(resetBtn);
        popover.appendChild(head);

        const mkRow = (title, desc, rightNode) => {
            const row = el('div', {
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '10px',
                padding: '7px 4px'
            });
            const left = el('div', { display: 'flex', flexDirection: 'column', gap: '1px' });
            left.appendChild(el('span', { fontSize: '12.5px', fontWeight: '500', color: T.text }, title));
            if (desc) left.appendChild(el('span', { fontSize: '11px', color: T.subtext }, desc));
            row.appendChild(left);
            row.appendChild(rightNode);
            return row;
        };

        const enableTypo = hasFeature('typography');
        const enableScroll = hasFeature('scrollLock');

        if (enableTypo) {
            // 1. 版心宽度开关 + 连续调节滑块
            popover.appendChild(mkRow('自定义宽度', '调节页面左右留白', createSwitch(state.cfg.wide, (v) => {
                state.cfg.wide = v; saveCfg(); applyLayoutScan(true); renderUI({ popover: true });
            }, T)));

            if (state.cfg.wide) {
                const sliderRow = el('div', {
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '2px 4px 8px'
                });
                const slider = el('input', {
                    flex: '1',
                    cursor: 'pointer',
                    accentColor: T.accent,
                    height: '4px',
                    margin: '0'
                });
                slider.type = 'range';
                slider.min = '55';
                slider.max = '100';
                slider.step = '1';
                slider.value = String(state.cfg.widthPct);

                const pctLabel = el('span', {
                    fontSize: '11.5px',
                    color: T.subtext,
                    minWidth: '34px',
                    textAlign: 'right'
                }, `${state.cfg.widthPct}%`);

                // 拖动滑块时只更新已标记容器的宽度，不重绘弹窗DOM，保证丝滑
                slider.oninput = () => {
                    state.cfg.widthPct = Number(slider.value);
                    pctLabel.textContent = `${state.cfg.widthPct}%`;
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
                display: 'flex',
                alignItems: 'center',
                gap: '2px',
                background: T.surface,
                borderRadius: '999px',
                padding: '2px 4px'
            });
            const mkStepBtn = (txt, delta) => {
                const b = el('button', {
                    width: '24px',
                    height: '24px',
                    borderRadius: '50%',
                    border: 'none',
                    background: 'transparent',
                    color: T.text,
                    cursor: 'pointer',
                    fontSize: '13px'
                }, txt);
                b.onclick = () => {
                    state.cfg.fontSize = Math.min(26, Math.max(13, state.cfg.fontSize + delta));
                    saveCfg(); syncStyles(); renderUI({ popover: true });
                };
                return b;
            };
            stepper.appendChild(mkStepBtn('−', -1));
            stepper.appendChild(el('span', { fontSize: '12px', minWidth: '34px', textAlign: 'center', color: T.text }, `${state.cfg.fontSize}px`));
            stepper.appendChild(mkStepBtn('+', 1));
            popover.appendChild(mkRow('正文字号', '', stepper));

            // 3. 行间呼吸（三档分段胶囊）
            const mkSegGroup = (items, currentVal, onPick) => {
                const box = el('div', {
                    display: 'flex',
                    background: T.surface,
                    borderRadius: '999px',
                    padding: '2px',
                    gap: '2px'
                });
                for (const [key, label] of items) {
                    const active = key === currentVal;
                    const b = el('button', {
                        border: 'none',
                        borderRadius: '999px',
                        padding: '3px 8px',
                        fontSize: '11.5px',
                        cursor: 'pointer',
                        fontWeight: active ? '600' : '400',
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
                state.cfg.lineSpacing,
                (k) => { state.cfg.lineSpacing = k; saveCfg(); syncStyles(); renderUI({ popover: true }); }
            )));

            // 4. 正文字体
            popover.appendChild(mkRow('正文字体', '', mkSegGroup(
                [['sans', '黑体'], ['serif', '书卷宋体']],
                state.cfg.fontFamily,
                (k) => { state.cfg.fontFamily = k; saveCfg(); syncStyles(); renderUI({ popover: true }); }
            )));

            // 5. 护眼底色小圆点
            const swatchBox = el('div', { display: 'flex', alignItems: 'center', gap: '7px' });
            for (const [key, info] of Object.entries(PAPER_THEMES)) {
                const active = state.cfg.paperTheme === key;
                const dot = el('button', {
                    width: '20px',
                    height: '20px',
                    borderRadius: '50%',
                    padding: '0',
                    cursor: 'pointer',
                    background: info.swatch,
                    border: active ? `2px solid ${T.accent}` : `1px solid ${T.border}`,
                    boxShadow: active ? `0 0 0 2px ${T.accentBg}` : 'none'
                });
                dot.title = info.label;
                dot.onclick = () => {
                    state.cfg.paperTheme = key;
                    saveCfg();
                    syncStyles();
                    renderUI({ popover: true });
                };
                swatchBox.appendChild(dot);
            }
            popover.appendChild(mkRow('阅读底色', '', swatchBox));

            if (enableScroll) {
                popover.appendChild(el('div', { height: '1px', background: T.border, margin: '6px 0' }));
            }
        }

        // 6. 防跳底开关
        if (enableScroll) {
            popover.appendChild(mkRow('禁止自动跳底', '点击引用编号时自动临时放行', createSwitch(state.cfg.scrollLock, (v) => {
                state.cfg.scrollLock = v; saveCfg(); syncStyles(); renderUI({ popover: true });
            }, T)));
        }

        // 7. 站点专属扩展设置项
        site.renderSettings?.({ popover, mkRow, createSwitch, T, state, saveCfg, renderUI });
    };

    const syncBusyOverlay = () => {
        const ui = state.ui;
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

        overlayInput.style.fontSize = cs.fontSize || `${state.cfg.fontSize}px`;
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
        const ui = state.ui;
        if (!ui) return;
        const { queueList, overlayInput } = ui;
        const showList = state.isDrawerOpen && state.queue.length > 0;
        const renderKey = `${showList}|${T.bg}|${JSON.stringify(state.queue)}`;
        if (renderKey === lastQueueRenderKey) return;
        lastQueueRenderKey = renderKey;

        queueList.style.display = showList ? 'block' : 'none';
        if (!showList) {
            queueList.replaceChildren();
            return;
        }

        queueList.replaceChildren();
        state.queue.forEach((q, idx) => {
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
                [state.queue[idx - 1], state.queue[idx]] = [state.queue[idx], state.queue[idx - 1]];
                saveQueue(); renderUI();
            }));
            if (idx < state.queue.length - 1) actions.appendChild(mkTiny('↓', '下移', () => {
                [state.queue[idx + 1], state.queue[idx]] = [state.queue[idx], state.queue[idx + 1]];
                saveQueue(); renderUI();
            }));
            actions.appendChild(mkTiny('编辑', '移回输入框编辑', () => {
                state.queue.splice(idx, 1);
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
                state.queue.splice(idx, 1); saveQueue(); renderUI();
            }));
            row.appendChild(actions);
            queueList.appendChild(row);
        });
    };

    const renderUI = (opts = {}) => {
        const ui = state.ui;
        if (!ui) return;
        syncStyles();
        const T = getTheme();
        const {
            cornerPill, tuneBtn, popover,
            dock, drawerCard, drawerTitle, clearBtn,
            statusBar, statusDot, statusText, nextBtn, toggleRunBtn, drawerToggleBtn
        } = ui;

        if (cornerPill && tuneBtn && popover) {
            cornerPill.style.background = T.bg;
            cornerPill.style.borderColor = T.border;
            cornerPill.style.boxShadow = T.shadow;
            tuneBtn.style.color = state.isSettingsOpen ? T.accent : T.subtext;

            popover.style.display = state.isSettingsOpen ? 'flex' : 'none';
            if (state.isSettingsOpen && opts.popover) {
                renderPopoverContent(popover, T);
            }
        }

        const showDock = state.queue.length > 0 || state.inFlight;
        if (!showDock) {
            state.isDrawerOpen = false;
            dock.style.display = 'none';
            syncBusyOverlay();
            return;
        }

        dock.style.display = 'flex';
        if (state.queue.length === 0) state.isDrawerOpen = false;

        // 纯队列清单（无多余输入框）
        const showDrawer = state.isDrawerOpen && state.queue.length > 0;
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
        statusDot.style.background = state.inFlight ? '#e37400' : (state.isAutoRunning ? '#1e8e3e' : T.subtext);

        let msg = '';
        if (state.inFlight) {
            const p = state.currentQuestion.length > 22 ? state.currentQuestion.slice(0, 22) + '…' : state.currentQuestion;
            msg = `正在回答「${p}」` + (state.queue.length ? ` · 待发 ${state.queue.length} 条` : '');
        } else if (state.diagHint && state.isAutoRunning) {
            msg = `${state.diagHint} · 待发 ${state.queue.length} 条`;
        } else if (state.isAutoRunning && state.queue.length > 0) {
            msg = `自动发送中 · 待发 ${state.queue.length} 条`;
        } else {
            msg = `已暂停 · 还有 ${state.queue.length} 条排队`;
        }
        statusText.textContent = msg;

        nextBtn.style.display = state.inFlight ? '' : 'none';
        toggleRunBtn.style.display = (state.queue.length > 0 || state.inFlight) ? '' : 'none';
        toggleRunBtn.textContent = state.isAutoRunning ? '暂停' : '继续';
        drawerToggleBtn.style.display = state.queue.length > 0 ? '' : 'none';
        drawerToggleBtn.textContent = showDrawer ? '收起' : `清单(${state.queue.length})`;

        lastDockPosKey = '';
        positionDock();
        syncBusyOverlay();
    };

    const ensureUI = () => {
        syncStyles();
        if (!document.body || document.getElementById('gn-queue-dock')) return;

        const showCornerSettings = hasFeature('typography') || hasFeature('scrollLock');
        let cornerPill = null;
        let tuneBtn = null;
        let popover = null;

        if (showCornerSettings) {
            // 右下角仅保留极简“排版”入口
            cornerPill = el('div', {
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

            tuneBtn = el('button', {});
            tuneBtn.className = 'gn-pill-btn';
            tuneBtn.title = '简悦风阅读排版与防跳底设置';
            tuneBtn.appendChild(svgIcon(['M4 21v-7', 'M4 10V3', 'M12 21v-9', 'M12 8V3', 'M20 21v-5', 'M20 12V3', 'M1 14h6', 'M9 8h6', 'M17 16h6'], 14));
            tuneBtn.appendChild(el('span', {}, '排版'));
            tuneBtn.onclick = (e) => {
                e.stopPropagation();
                state.isSettingsOpen = !state.isSettingsOpen;
                renderUI({ popover: true });
            };

            cornerPill.appendChild(tuneBtn);
            document.body.appendChild(cornerPill);

            popover = el('div', {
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
        }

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
            state.queue.push(v);
            overlayInput.value = '';
            saveQueue();
            state.isAutoRunning = true;
            renderUI();
            const curInput = findNativeInput();
            const curComp = findComposerRoot(curInput);
            if (curInput && !state.inFlight && !isSiteBusy(curInput, curComp)) {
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
            position: 'fixed',
            zIndex: '2147483640',
            display: 'none',
            flexDirection: 'column'
        });
        dock.id = 'gn-queue-dock';

        const drawerCard = el('div', {
            border: '1px solid',
            borderRadius: '14px',
            overflow: 'hidden',
            display: 'none',
            flexDirection: 'column',
            marginBottom: '6px'
        });
        const drawerHead = el('div', {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '6px 10px 2px',
            fontSize: '11.5px'
        });
        const drawerTitle = el('span', {}, '待发队列');
        const clearBtn = el('button', {}, '清空');
        clearBtn.className = 'gn-ghost-btn';
        clearBtn.onclick = () => {
            state.queue = []; state.diagHint = ''; state.isDrawerOpen = false; saveQueue(); renderUI();
        };
        drawerHead.appendChild(drawerTitle);
        drawerHead.appendChild(clearBtn);

        const queueList = el('div', { maxHeight: '170px', overflowY: 'auto', padding: '4px 8px 6px', display: 'none' });
        drawerCard.appendChild(drawerHead);
        drawerCard.appendChild(queueList);

        const statusBar = el('div', {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px',
            padding: '5px 12px',
            borderRadius: '999px',
            border: '1px solid',
            fontSize: '12px'
        });
        const statusLeft = el('div', {
            display: 'flex',
            alignItems: 'center',
            gap: '7px',
            flex: '1',
            overflow: 'hidden',
            whiteSpace: 'nowrap',
            textOverflow: 'ellipsis'
        });
        const statusDot = el('span', {
            width: '7px',
            height: '7px',
            borderRadius: '50%',
            flexShrink: '0'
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
            state.inFlight = false; state.currentQuestion = ''; state.diagHint = ''; renderUI();
            if (state.isAutoRunning && state.queue.length > 0) trySendNext();
        });
        const toggleRunBtn = mkLink('暂停', () => {
            state.isAutoRunning = !state.isAutoRunning; state.diagHint = ''; renderUI();
        });
        const drawerToggleBtn = mkLink('清单', () => {
            state.isDrawerOpen = !state.isDrawerOpen; renderUI();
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
                if (state.isSettingsOpen && t && !t.closest('#gn-settings-popover') && !t.closest('#gn-corner-pill')) {
                    state.isSettingsOpen = false;
                    renderUI({ popover: true });
                }
            }, true);

            window.addEventListener('resize', () => {
                state.layoutDirty = true;
                applyLayoutScan(false);
                lastDockPosKey = '';
                positionDock();
                syncBusyOverlay();
            });
        }

        state.ui = {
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
        renderUI({ popover: state.isSettingsOpen });
        applyLayoutScan(true);
    };

    return {
        invalidateDockPosition,
        positionDock,
        syncBusyOverlay,
        renderUI,
        ensureUI
    };
})();
