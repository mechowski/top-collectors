(() => {
  const key = 'smenaThemeV1';
  let theme = 'dark';
  try { const saved = localStorage.getItem(key); if (saved === 'light' || saved === 'dark') theme = saved; } catch {}
  const root = document.documentElement;
  function apply(value) {
    theme = value;
    root.dataset.theme = value;
    const button = document.getElementById('themeToggle');
    if (button) {
      button.textContent = value === 'dark' ? 'Светлая тема' : 'Тёмная тема';
      button.setAttribute('aria-pressed', String(value === 'dark'));
      button.setAttribute('aria-label', value === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему');
    }
  }
  apply(theme);
  document.addEventListener('DOMContentLoaded', () => {
    apply(theme);
    document.getElementById('themeToggle').addEventListener('click', () => {
      apply(theme === 'dark' ? 'light' : 'dark');
      try { localStorage.setItem(key, theme); } catch {}
    });
  });
  window.addEventListener('storage', event => {
    if (event.key === key) apply(event.newValue === 'light' ? 'light' : 'dark');
  });
})();

(() => {const root=document.documentElement;let glass=true;try{glass=localStorage.getItem('smenaGlassV1')!=='off';}catch{}function apply(){root.dataset.glass=glass?'on':'off';const b=document.getElementById('glassToggle');if(b){b.setAttribute('aria-pressed',String(glass));b.textContent=glass?'Обычный дизайн':'Liquid Glass';}}apply();document.addEventListener('DOMContentLoaded',()=>{apply();document.getElementById('glassToggle').onclick=()=>{glass=!glass;apply();try{localStorage.setItem('smenaGlassV1',glass?'on':'off');}catch{}};});})();
