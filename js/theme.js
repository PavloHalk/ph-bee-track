import { loadConfig, saveConfig } from './pyapi.js';

// Interface theme. The chosen one is stored as "theme" in config.json and applied to
// the document root, from where both the app's own CSS and Bootstrap's palette follow.
export const THEME_LIGHT = 'default_light';
export const THEME_DARK = 'default_dark';
export const availableThemes = [THEME_LIGHT, THEME_DARK];

let currentTheme = THEME_LIGHT;

// Paints the interface from the saved theme. A config without the key (or with an
// unknown value) gets the light theme written into it right away, so the file always
// says which theme the app is running in.
export async function initTheme() {
    const config = await loadConfig();

    if (!availableThemes.includes(config.theme)) {
        config.theme = THEME_LIGHT;
        await saveConfig(config);
    }

    applyTheme(config.theme);
}

export function getTheme() {
    return currentTheme;
}

export function isDarkTheme() {
    return currentTheme === THEME_DARK;
}

export async function setTheme(theme) {
    applyTheme(theme);

    // Re-read instead of keeping a copy around, so a language switch that happened
    // meanwhile is not written back over.
    const config = await loadConfig();
    config.theme = currentTheme;
    await saveConfig(config);

    // Views that build colors in JS (the heat map) repaint on this.
    document.dispatchEvent(new CustomEvent('theme-changed', { detail: { theme: currentTheme } }));
}

export async function toggleTheme() {
    await setTheme(currentTheme === THEME_DARK ? THEME_LIGHT : THEME_DARK);
}

// data-theme drives the app's own rules; data-bs-theme flips Bootstrap's palette and,
// through its color-scheme, the native form controls (inputs, selects, scrollbars).
function applyTheme(theme) {
    currentTheme = availableThemes.includes(theme) ? theme : THEME_LIGHT;

    document.documentElement.dataset.theme = currentTheme;
    document.documentElement.dataset.bsTheme = currentTheme === THEME_DARK ? 'dark' : 'light';
}
