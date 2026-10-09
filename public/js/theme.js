(() => {
  const key = 'smenaThemeV1';
  let theme = 'dark';
  try { const saved = localStorage.getItem(key); if (saved === 'light' || saved === 'dark') theme = saved; } catch {}
  const root = document.documentElement;
  let themeChange = 0;
  function pauseTransitions() {
    const change = ++themeChange;
    root.classList.add('theme-changing');
    // Keep transitions paused through the first paint in the new theme.
    window.requestAnimationFrame(() => {
      if (change !== themeChange) return;
      window.requestAnimationFrame(() => {
        if (change === themeChange) root.classList.remove('theme-changing');
      });
    });
  }
  function apply(value) {
    if (root.dataset.theme && root.dataset.theme !== value) pauseTransitions();
    theme = value;
    root.dataset.theme = value;
    const button = document.getElementById('themeToggle');
    if (button) {
      button.textContent = value === 'dark' ? 'Светлая тема' : 'Тёмная тема';
      button.setAttribute('aria-label', value === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему');
    }
  }
  apply(theme);
  document.addEventListener('DOMContentLoaded', () => {
    apply(theme);
    document.getElementById('themeToggle')?.addEventListener('click', () => {
      apply(theme === 'dark' ? 'light' : 'dark');
      try { localStorage.setItem(key, theme); } catch {}
    });
  });
  window.addEventListener('storage', event => {
    if (event.key === key) apply(event.newValue === 'light' ? 'light' : 'dark');
  });
})();
