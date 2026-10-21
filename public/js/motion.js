(() => {
  const root = document.documentElement;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const animations = new Map();
  let keyboard = false;
  document.addEventListener('keydown', () => {
    keyboard = true;
    root.dataset.input = 'keyboard';
    cancelAll();
  }, true);
  document.addEventListener('pointerdown', () => {
    keyboard = false;
    root.dataset.input = 'pointer';
  }, true);

  function cancel(element) {
    animations.get(element)?.cancel();
    animations.delete(element);
  }
  function cancelAll() {
    for (const element of animations.keys()) cancel(element);
  }
  function play(element, frames, duration = 200) {
    cancel(element);
    if (!element?.animate || keyboard || root.classList.contains('theme-changing')) return;
    const easing = getComputedStyle(root).getPropertyValue('--motion-ease').trim();
    const animation = element.animate(frames, {duration, easing, fill: 'none'});
    animations.set(element, animation);
    const cleanup = () => {
      if (animations.get(element) === animation) animations.delete(element);
    };
    animation.addEventListener('finish', cleanup, {once: true});
    animation.addEventListener('cancel', cleanup, {once: true});
  }

  // Watch only dialog state, never entire tables or their changing contents.
  document.querySelectorAll('.modal,.people-detail-modal').forEach(modal => {
    let open = modal.classList.contains('open');
    const card = modal.querySelector('.modal-card,.people-detail-card');
    new MutationObserver(() => {
      const next = modal.classList.contains('open');
      if (next === open) return;
      open = next;
      if (!open) { cancel(card); return; }
      const frames = reduced.matches
        ? [{opacity: 0}, {opacity: 1}]
        : [{opacity: 0, transform: 'translateY(4px)'}, {opacity: 1, transform: 'none'}];
      play(card, frames, reduced.matches ? 120 : 200);
    }).observe(modal, {attributes: true, attributeFilter: ['class']});
  });

  // Native details keeps its keyboard and dismissal behavior; only opening moves.
  document.querySelectorAll('.release-notes').forEach(disclosure => {
    const panel = disclosure.querySelector('.release-notes-panel');
    let open = disclosure.open;
    disclosure.addEventListener('toggle', () => {
      const next = disclosure.open;
      if (next === open) return;
      open = next;
      if (!open) { cancel(panel); return; }
      play(panel, reduced.matches
        ? [{opacity: 0}, {opacity: 1}]
        : [{opacity: 0, transform: 'translateY(-4px) scale(0.97)'}, {opacity: 1, transform: 'none'}], reduced.matches ? 120 : 180);
    });
  });

  // Keep the visible fill across a DOM refresh, so a second update can interrupt it.
  function captureProgress(container) {
    const previous = new Map();
    container.querySelectorAll('.carrier-track[data-progress-key]').forEach(track => {
      const fill = track.firstElementChild;
      if (fill) previous.set(track.dataset.progressKey, getComputedStyle(fill).transform);
    });
    return previous;
  }
  function restoreProgress(container, previous) {
    if (!previous) return;
    container.querySelectorAll('.carrier-track[data-progress-key]').forEach(track => {
      const fill = track.firstElementChild, from = previous.get(track.dataset.progressKey);
      if (!fill || !from || from === getComputedStyle(fill).transform || reduced.matches) return;
      play(fill, [{transform: from}, {transform: fill.style.transform}]);
    });
    // Detached fills must not retain running animations after a re-render.
    for (const element of animations.keys()) if (!element.isConnected) cancel(element);
  }
  globalThis.SmenaMotion = {captureProgress, restoreProgress};
  reduced.addEventListener('change', cancelAll);
  new MutationObserver(cancelAll).observe(root, {attributes: true, attributeFilter: ['data-theme']});
  window.addEventListener('pagehide', cancelAll);
})();
