(() => {
    const isFreshScope = (key) => (
        key === '/' ||
        key === '/prompts/new_chat' ||
        key === '/app/prompts/new_chat' ||
        key === '/prompts/new_chat/' ||
        key === '/app/prompts/new_chat/'
    );

    GNState.registerSite({
        id: 'aistudio',
        features: {
            queue: true,
            typography: false,
            scrollLock: false
        },
        plainEnterSubmits: false,
        defaultCfg: {},
        matches: (loc) => loc.hostname === 'aistudio.google.com',
        getScopeKey: (loc) => {
            const p = loc.pathname || 'root';
            const clean = p.replace(/^\/u\/\d+(?=\/|$)/, '');
            const promptMatch = clean.match(/^(?:\/app)?\/prompts\/([^/?#]+)/);
            if (promptMatch && promptMatch[1] !== 'new_chat') {
                return `aistudio_${promptMatch[1]}`;
            }
            return clean || 'root';
        },
        // 新建对话发送首条后，URL 会从 /prompts/new_chat 变为 /prompts/<id>，保留当前排队任务
        shouldMigrateScope: (prevKey, nextKey, hasActiveWork) => (
            isFreshScope(prevKey) && nextKey.startsWith('aistudio_') && hasActiveWork
        ),
        selectors: {
            chatContainers: ['ms-chat-session', 'ms-prompt-renderer', 'ms-autoscroll-container'],
            messageNodes: ['ms-chat-turn', '.chat-turn-container', '.turn-content'],
            composer: ['.prompt-box-container', '.composer-surface'],
            input: [
                '.prompt-box-container textarea[formcontrolname="promptText"]',
                'textarea[formcontrolname="promptText"]',
                '.prompt-box-container textarea'
            ],
            submit: [
                'ms-run-button button',
                '.composer-send-button button',
                'button.ctrl-enter-submits'
            ],
            busy: [
                'ms-run-button .mat-mdc-progress-spinner',
                'ms-run-button mat-spinner',
                'ms-run-button .stoppable',
                'ms-run-button button[aria-label*="Stop" i]',
                'ms-run-button button[aria-label*="停止"]'
            ]
        },
        extraCss: ''
    });
})();
