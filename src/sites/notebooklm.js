(() => {
    GNState.registerSite({
        id: 'notebooklm',
        defaultCfg: {},
        matches: (loc) => (
            loc.hostname === 'notebooklm.google.com' ||
            loc.hostname === 'notebook.google.com'
        ),
        getScopeKey: (loc) => {
            const p = loc.pathname || 'root';
            const nb = p.match(/\/notebook\/([^/?#]+)/);
            return nb ? nb[1] : p;
        },
        selectors: {
            chatContainers: ['chat-panel', '.chat-panel'],
            messageNodes: [
                'labs-tailwind-doc-viewer',
                '.message-text-content',
                '.to-user-container',
                '.messages-container'
            ],
            typoTargets: [
                '.message-text-content',
                '.to-user-container',
                'labs-tailwind-doc-viewer',
                'labs-tailwind-structural-element-view-v2',
                'textarea.query-box-input'
            ],
            typoInheritContainers: [
                '.message-text-content',
                '.to-user-container',
                'labs-tailwind-doc-viewer',
                'labs-tailwind-structural-element-view-v2'
            ],
            paragraphGapTargets: [
                'labs-tailwind-doc-viewer [class*="paragraph"]',
                'labs-tailwind-structural-element-view-v2'
            ],
            paperBgContainers: ['.chat-panel-content', '.messages-container', '.chat-messages'],
            paperTextTargets: ['.message-text-content', 'labs-tailwind-doc-viewer'],
            paperTransparentTargets: ['.to-user-container'],
            paperBubbleSurfaceTargets: [],
            paperInputTargets: ['textarea.query-box-input'],
            paperDarkComposerTargets: ['.query-box', '.omnibar-container'],
            widthScanNodes: ['labs-tailwind-doc-viewer'],
            input: ['textarea.query-box-input', '.query-box textarea', 'chat-panel textarea'],
            submit: ['button.submit-button'],
            busy: ['.avatar_spinner_animation']
        },
        extraCss: ''
    });
})();
