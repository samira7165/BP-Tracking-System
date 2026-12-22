// Light or dark look. Loaded in <head> so the page never flashes the wrong colours.
// Until someone picks one, the site follows the phone or computer setting.
(() => {
  const KEY = 'sc_theme';
  const root = document.documentElement;
  const system = matchMedia('(prefers-color-scheme: dark)');
  const saved = () => {
    try {
      return localStorage.getItem(KEY);
    } catch {
      return null;
    }
  };
  const current = () => root.dataset.theme;
  const apply = (theme) => {
    root.dataset.theme = theme;
    document.querySelectorAll('.theme-btn').forEach(label);
  };
  apply(saved() || (system.matches ? 'dark' : 'light'));
  system.addEventListener('change', (e) => saved() || apply(e.matches ? 'dark' : 'light'));

  const SUN = '<circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" />';
  const MOON = '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />';
  function label(button) {
    const dark = current() === 'dark';
    // An icon is a switch that is on or off; a word says what pressing it does
    if (button.classList.contains('theme-icon')) button.setAttribute('aria-pressed', String(dark));
    const icon = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${dark ? SUN : MOON}</svg>`;
    // The admin menu has room for words; elsewhere the icon has a label for screen readers
    button.innerHTML = button.classList.contains('theme-text') ? `${icon}${dark ? 'Light mode' : 'Dark mode'}` : icon;
    button.title = dark ? 'Switch to light mode' : 'Switch to dark mode';
  }
  function make(extra) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `theme-btn ${extra}`;
    if (extra.includes('theme-icon')) button.setAttribute('aria-label', 'Dark mode');
    button.onclick = () => {
      const next = current() === 'dark' ? 'light' : 'dark';
      try {
        localStorage.setItem(KEY, next);
      } catch {}
      apply(next);
    };
    label(button);
    return button;
  }
  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('body > header').forEach((h) => h.append(make('theme-icon')));
    document.querySelectorAll('.side-foot').forEach((f) => f.prepend(make('theme-text link')));
    document.querySelectorAll('main.login').forEach((m) => m.append(make('theme-icon theme-float')));
  });
})();
