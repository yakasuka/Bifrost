// BIFROST inline icon set — a single, quiet linear language.
// 24px geometry, currentColor strokes, no colour fills and no emoji.
// Matches the restrained, monochrome iconography of a native utility.
(function (root) {
  'use strict';

  const PATHS = {
    // navigation / chrome
    back: '<path d="M19 12H5m6-6-6 6 6 6"/>',
    reload: '<path d="M20 11a8 8 0 1 0-2.3 6.7M20 5v6h-6"/>',
    settings: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
    pin: '<path d="M12 17v5M8 3h8l-1 5 3 3v2H6v-2l3-3-1-5Z"/>',
    minimize: '<path d="M5 12h14"/>',
    close: '<path d="m6 6 12 12M18 6 6 18"/>',
    chevron: '<path d="m9 6 6 6-6 6"/>',
    arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
    bridge: '<path d="M3 19h18M5 19v-8M19 19v-8M3 11c3.5-4.5 14.5-4.5 18 0M9 19v-5M15 19v-5"/>',

    // connection modes
    panel: '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M3 9h18M8 21h8M12 18v3"/>',
    core: '<path d="M12 3v18M4.5 7.5 12 12l7.5-4.5M4.5 16.5 12 12l7.5 4.5"/>',
    remote: '<path d="M10 13a5 5 0 0 0 7 .3l2-2a5 5 0 0 0-7-7l-1 1"/><path d="M14 11a5 5 0 0 0-7-.3l-2 2a5 5 0 0 0 7 7l1-1"/>',

    // status / resources
    dashboard: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    server: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
    shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6l-8-3Z"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 8-8M16 7l2 2M14 9l2 2"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
    folder: '<path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6Z"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    alert: '<path d="M12 3 2 20h20L12 3Z"/><path d="M12 9v5M12 17h.01"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
    tray: '<path d="M4 9V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v4M4 9h4l2 3h4l2-3h4v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V9Z"/>',
    chart: '<path d="M5 20v-6M12 20V6M19 20v-9M3 20h18"/>',
    power: '<path d="M12 3v9M6.3 6.3a8 8 0 1 0 11.4 0"/>',
    bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z"/>',

    // appearance toggle: cross-fading sun / moon, same line weight as the rest
    theme: '<g class="theme-icon-sun"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.2 5.2l1.5 1.5M17.3 17.3l1.5 1.5M5.2 18.8l1.5-1.5M17.3 6.7l1.5-1.5"/></g><path class="theme-icon-moon" d="M20.3 14.9A8.5 8.5 0 0 1 9.1 3.7a8.5 8.5 0 1 0 11.2 11.2Z"/>'
  };

  function markup(name) {
    return '<svg viewBox="0 0 24 24" class="ui-icon" aria-hidden="true" focusable="false" ' +
      'fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
      (PATHS[name] || PATHS.info) + '</svg>';
  }

  function paint(scope) {
    const target = scope || document;
    target.querySelectorAll('[data-icon]').forEach((el) => {
      el.innerHTML = markup(el.dataset.icon);
    });
    // Back-compat: any stale [data-emoji] markers lose their glyph and are
    // hidden rather than rendering a colour emoji.
    target.querySelectorAll('[data-emoji]').forEach((el) => {
      el.textContent = '';
      el.classList.add('emoji-retired');
    });
  }

  root.BIFROST_ICONS = { paint, markup, PATHS };
})(globalThis);
