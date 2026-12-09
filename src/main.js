(() => {
    const site = GNState.init();
    GNScroll.init();
    GNQueue.init();
    site.setup?.();

    const onReady = () => {
        GNUI.ensureUI();
        site.onReady?.();
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', onReady);
    } else {
        onReady();
    }

    setInterval(() => GNQueue.tick(), 600);

    setInterval(() => {
        GNQueue.syncScope();
        GNUI.ensureUI();
        site.onTick?.();
        const st = GNState.state;
        if (GNState.hasFeature('typography') && (st.layoutDirty || !st.lastObservedChatEl || !st.lastObservedChatEl.isConnected)) {
            GNTypography.applyLayoutScan(false);
        }
        if (st.ui && st.ui.dock.style.display !== 'none') {
            GNUI.positionDock();
        }
        GNUI.syncBusyOverlay();
    }, 1200);
})();
