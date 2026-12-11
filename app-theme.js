const THEME_STORAGE_KEY = 'attunementInsightTheme:v1';

function getStoredTheme() {
  return localStorage.getItem(THEME_STORAGE_KEY) || 'auto';
}

function applyTheme(theme) {
  const root = document.documentElement;
  const effectiveTheme =
    theme === 'auto'
      ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      : theme;

  if (theme === 'dark') {
    root.setAttribute('data-theme', 'dark');
    root.style.colorScheme = 'dark';
  } else if (theme === 'light') {
    root.setAttribute('data-theme', 'light');
    root.style.colorScheme = 'light';
  } else {
    root.removeAttribute('data-theme');
    root.style.colorScheme = '';
  }

  const btn = document.getElementById('themeToggleButton');
  if (btn) {
    btn.setAttribute(
      'aria-label',
      effectiveTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'
    );
    btn.setAttribute('data-theme-active', effectiveTheme);
  }
}

function initTheme() {
  applyTheme(getStoredTheme());
}

function handleThemeToggle() {
  const currentTheme = getStoredTheme();
  const isDark =
    currentTheme === 'dark' ||
    (currentTheme === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  const nextTheme = isDark ? 'light' : 'dark';
  localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
  applyTheme(nextTheme);
}

function applyStoredThemeBeforePaint() {
  const stored = localStorage.getItem(THEME_STORAGE_KEY);
  if (stored === 'dark') {
    document.documentElement.setAttribute('data-theme', 'dark');
    document.documentElement.style.colorScheme = 'dark';
  } else if (stored === 'light') {
    document.documentElement.setAttribute('data-theme', 'light');
    document.documentElement.style.colorScheme = 'light';
  }
}

export {
  THEME_STORAGE_KEY,
  applyStoredThemeBeforePaint,
  applyTheme,
  getStoredTheme,
  handleThemeToggle,
  initTheme
};
