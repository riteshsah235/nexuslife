/* Theme is independent of authentication, network requests and workspace data. */
(() => {
  const root = document.documentElement;
  function setTheme(value) {
    root.classList.toggle('dark', value === 'dark');
    root.dataset.theme = value;
    const button = document.getElementById('theme-toggle');
    if (button) {
      button.textContent = value === 'dark' ? '☾' : '☼';
      button.setAttribute('aria-label', value === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
      button.setAttribute('aria-pressed', String(value === 'dark'));
      button.title = value === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
    }
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', value === 'dark' ? '#151816' : '#ffffff');
  }
  let preference;
  try { preference = localStorage.getItem('nexuslife-theme'); } catch {}
  setTheme(preference === 'dark' || (!preference && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light');
  document.addEventListener('DOMContentLoaded', () => {
    setTheme(root.dataset.theme);
    document.getElementById('theme-toggle')?.addEventListener('click', () => {
      const next = root.classList.contains('dark') ? 'light' : 'dark';
      setTheme(next);
      try { localStorage.setItem('nexuslife-theme', next); } catch {}
    });
  });
  window.addEventListener('storage', event => { if (event.key === 'nexuslife-theme') setTheme(event.newValue === 'dark' ? 'dark' : 'light'); });
})();
