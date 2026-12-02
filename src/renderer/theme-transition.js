// Circular palette reveal, shared with Yggdrasil config-builder.
// The palette itself is swapped inside startViewTransition so every gradient,
// glass edge and shadow changes in one painted frame. Browsers without View
// Transitions (and reduced-motion users) fall back to an instant swap.
(function (root) {
  'use strict';

  function reveal(change, origin) {
    if (typeof change !== 'function') return;
    var reduce = typeof matchMedia === 'function' &&
      matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || typeof document.startViewTransition !== 'function') {
      change();
      return;
    }

    var box = origin && origin.getBoundingClientRect ? origin.getBoundingClientRect() : null;
    var x = box ? box.left + box.width / 2 : window.innerWidth / 2;
    var y = box ? box.top + box.height / 2 : window.innerHeight / 2;
    var radius = Math.ceil(Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y)
    ));

    var transition = document.startViewTransition(function () { change(); });
    transition.ready.then(function () {
      return document.documentElement.animate({
        clipPath: [
          'circle(0px at ' + x + 'px ' + y + 'px)',
          'circle(' + radius + 'px at ' + x + 'px ' + y + 'px)',
        ],
      }, {
        duration: 560,
        easing: 'cubic-bezier(.22, 1, .36, 1)',
        pseudoElement: '::view-transition-new(root)',
      }).finished;
    }).catch(function () { /* another transition won; palette already swapped */ });
  }

  root.BIFROST_THEME_TRANSITION = { reveal: reveal };
})(globalThis);
