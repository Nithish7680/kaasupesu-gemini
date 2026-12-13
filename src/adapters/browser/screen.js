// The screen around the phones: the wide layout fits itself to the window, and the Theme menu at the bottom left
// switches between the two themes. Moved out of public/app.js without a change in behaviour, to make room there for
// the live call.

// Fit the wide layout to the window, as browser zoom would: it is laid out for a window of about 1720 by 990 px,
// and a laptop screen is smaller, so it scales down (to 75% on a 1322 by 746 window). Narrow windows stack the
// phones instead and keep full size. --screen-h is the window height in zoomed pixels, for the phones' height.
const LAYOUT_SIZE = { width: 1720, height: 990 }; // the story, the owner's laptop and the buyer's phone
const WIDE_FROM = 1181; // the width at which the story sits beside the phones (index.html's media query)
const SMALLEST_FIT = 0.65;
// Two themes: the ₹500 note (the default) and turmeric. The choice is kept in this browser when storage allows;
// in a private window it lasts until the page is closed. The labels are fixed text, so they need no escaping.
const THEMES = { note: '₹500 note', turmeric: 'Turmeric' };
const THEME_KEY = 'kaasupesu-theme';

function fitToWindow() {
  const wide = window.innerWidth >= WIDE_FROM;
  const scale = Math.min(window.innerHeight / LAYOUT_SIZE.height, window.innerWidth / LAYOUT_SIZE.width, 1);
  const fit = wide ? Math.max(SMALLEST_FIT, scale) : 1;
  document.documentElement.style.zoom = String(fit);
  document.documentElement.style.setProperty('--screen-h', `${window.innerHeight / fit}px`);
}

function savedTheme() {
  try {
    return localStorage.getItem(THEME_KEY);
  } catch (err) {
    console.warn('Saved theme unavailable:', err.message);
    return null;
  }
}

// The Theme button at the bottom left opens a menu of the themes; Escape or a click anywhere else closes it.
function setUpThemes($theme, $themeMenu) {
  $themeMenu.innerHTML = Object.entries(THEMES)
    .map(([name, label]) => `<button type="button" role="menuitemradio" aria-checked="false" data-theme-choice="${name}">${label}</button>`)
    .join('');
  const applyTheme = (name) => {
    document.documentElement.dataset.theme = name;
    $theme.textContent = `Theme: ${THEMES[name]}`;
    for (const item of $themeMenu.querySelectorAll('[data-theme-choice]')) {
      item.setAttribute('aria-checked', String(item.dataset.themeChoice === name));
    }
    try {
      localStorage.setItem(THEME_KEY, name);
    } catch (err) {
      console.warn('Theme not saved:', err.message);
    }
  };
  const showThemeMenu = (open) => {
    $themeMenu.hidden = !open;
    $theme.setAttribute('aria-expanded', String(open));
  };
  const startTheme = savedTheme();
  applyTheme(THEMES[startTheme] ? startTheme : 'note');
  $theme.addEventListener('click', () => showThemeMenu($themeMenu.hidden));
  $themeMenu.addEventListener('click', (event) => {
    const choice = event.target.closest('[data-theme-choice]');
    if (!choice) return;
    applyTheme(choice.dataset.themeChoice);
    showThemeMenu(false);
    $theme.focus();
  });
  document.addEventListener('click', (event) => {
    if (!$themeMenu.hidden && !event.target.closest('.theme-dock')) showThemeMenu(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || $themeMenu.hidden) return;
    showThemeMenu(false);
    $theme.focus();
  });
}

export function setUpScreen() {
  window.addEventListener('resize', fitToWindow);
  fitToWindow();
  setUpThemes(document.getElementById('theme'), document.getElementById('theme-menu'));
}
