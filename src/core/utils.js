const GNUtils = (() => {
    const IS_MAC = typeof navigator !== 'undefined' &&
        /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
    const SHORTCUT_LABEL = IS_MAC ? '⌘+↵ 入队' : 'Ctrl+↵ 入队';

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
            width: '36px',
            height: '20px',
            borderRadius: '999px',
            border: 'none',
            padding: '2px',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            transition: 'background 0.18s ease',
            background: checked ? theme.toggleTrackOn : theme.toggleTrackOff,
            justifyContent: checked ? 'flex-end' : 'flex-start',
            flexShrink: '0'
        });
        const knob = el('span', {
            width: '16px',
            height: '16px',
            borderRadius: '50%',
            background: checked ? theme.toggleKnobOn : theme.toggleKnobOff,
            boxShadow: '0 1px 3px rgba(0,0,0,0.2)'
        });
        track.appendChild(knob);
        track.onclick = () => onChange(!checked);
        return track;
    };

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

    return {
        IS_MAC,
        SHORTCUT_LABEL,
        isOurUI,
        isVisible,
        el,
        svgIcon,
        createSwitch,
        resolveOpaqueBg
    };
})();
