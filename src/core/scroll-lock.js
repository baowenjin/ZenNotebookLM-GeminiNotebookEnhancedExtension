const GNScroll = (() => {
    const { isOurUI } = GNUtils;
    const { state, getSite, hasFeature } = GNState;

    const isScrollLocked = () => state.cfg.scrollLock && Date.now() > state.tempUnlockUntil;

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

    const init = () => {
        if (!hasFeature('scrollLock')) return;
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
            if (!state.cfg.scrollLock) return;
            const target = e.target instanceof Element ? e.target : null;
            if (!target || isOurUI(target)) return;

            const clickable = target.closest('button, a, [role="button"], [role="link"], span, sup, mat-icon');
            if (!clickable) return;

            const meta = (clickable.getAttribute('aria-label') || '') + ' ' +
                (clickable.className && typeof clickable.className === 'string' ? clickable.className : '');
            const txt = (clickable.textContent || '').trim();
            const chatScopeSelector = ['.gn-chat-col', ...(getSite().selectors.chatContainers || [])].join(', ');
            const isCitation = (/^\d{1,3}$/.test(txt) && Boolean(clickable.closest(chatScopeSelector))) ||
                Boolean(clickable.closest('.citation-marker, [class*="citation"], [data-citation]')) ||
                /citation|source|reference|arrow_downward|south|keyboard_arrow_down|引用|来源|底部|向下/i.test(meta) ||
                /^(arrow_downward|south|keyboard_arrow_down)$/i.test(txt);

            if (isCitation) {
                state.tempUnlockUntil = Date.now() + 1200;
            }
        }, true);
    };

    return { init };
})();
