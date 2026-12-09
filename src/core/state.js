const GNState = (() => {
    const CFG_KEY = 'gn_enhance_cfg_v4';
    const QUEUE_KEY = 'gn_enhance_queue_v4';

    const BASE_DEFAULT_CFG = {
        scrollLock: true,
        wide: true,
        widthPct: 86,          // 版心宽度 55 ~ 100 (%)
        fontSize: 17,          // 正文字号 13 ~ 26 (px)
        lineSpacing: 'normal', // compact | normal | loose
        fontFamily: 'sans',    // sans | serif
        paperTheme: 'auto'     // auto | warm | green | gray | dark
    };

    const sites = [];
    let activeSite = null;

    const FALLBACK_SITE = {
        id: 'default',
        features: {
            queue: true,
            typography: true,
            scrollLock: true
        },
        plainEnterSubmits: true,
        defaultCfg: {},
        selectors: {
            chatContainers: [],
            messageNodes: [],
            typoTargets: [],
            typoInheritContainers: [],
            paragraphGapTargets: [],
            paperBgContainers: [],
            paperTextTargets: [],
            paperTransparentTargets: [],
            paperBubbleSurfaceTargets: [],
            paperInputTargets: [],
            paperDarkComposerTargets: [],
            widthScanNodes: [],
            input: [],
            submit: [],
            busy: []
        },
        extraCss: '',
        matches: () => true,
        getScopeKey: (loc) => loc.pathname || 'root'
    };

    const registerSite = (adapter) => {
        sites.push(adapter);
    };

    const getSite = () => activeSite || FALLBACK_SITE;

    const hasFeature = (name) => {
        const feats = getSite().features;
        return !feats || feats[name] !== false;
    };

    const getDefaultCfg = () => Object.assign({}, BASE_DEFAULT_CFG, getSite().defaultCfg || {});

    const loadCfg = () => {
        const next = getDefaultCfg();
        try {
            const savedCfg = localStorage.getItem(CFG_KEY);
            if (savedCfg) Object.assign(next, JSON.parse(savedCfg));
        } catch (_) {}
        return next;
    };

    const getScopeKey = () => getSite().getScopeKey(location);
    const getQueueStorageKey = (scopeKey = getScopeKey()) => `${QUEUE_KEY}_${scopeKey}`;

    const loadQueueForScope = (scopeKey = getScopeKey()) => {
        const scopedKey = getQueueStorageKey(scopeKey);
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

    const state = {
        cfg: Object.assign({}, BASE_DEFAULT_CFG),
        activeScopeKey: '/',
        queue: [],
        tempUnlockUntil: 0,
        isSettingsOpen: false,
        isDrawerOpen: false,
        isAutoRunning: false,
        inFlight: false,
        currentQuestion: '',
        sentAt: 0,
        lastChatMutationAt: 0,
        sawNewChatMutation: false,
        sendAttemptLock: false,
        diagHint: '',
        layoutDirty: true,
        lastStyleKey: '',
        lastWidthStateKey: '',
        lastObservedChatEl: null,
        ui: null
    };

    const saveCfg = () => {
        try { localStorage.setItem(CFG_KEY, JSON.stringify(state.cfg)); } catch (_) {}
    };

    const saveQueue = () => {
        try { localStorage.setItem(getQueueStorageKey(state.activeScopeKey), JSON.stringify(state.queue)); } catch (_) {}
    };

    const removeQueueStorage = (scopeKey) => {
        try { localStorage.removeItem(getQueueStorageKey(scopeKey)); } catch (_) {}
    };

    const init = () => {
        activeSite = sites.find(s => s.matches(location)) || FALLBACK_SITE;
        state.cfg = loadCfg();
        state.activeScopeKey = getScopeKey();
        state.queue = loadQueueForScope(state.activeScopeKey);
        return activeSite;
    };

    return {
        CFG_KEY,
        QUEUE_KEY,
        state,
        registerSite,
        getSite,
        hasFeature,
        getDefaultCfg,
        loadCfg,
        saveCfg,
        getScopeKey,
        getQueueStorageKey,
        loadQueueForScope,
        saveQueue,
        removeQueueStorage,
        init
    };
})();
