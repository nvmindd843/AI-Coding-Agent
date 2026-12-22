import { createContext, useContext, useEffect, useState, useCallback } from 'react';

const STORAGE_KEY = 'aca.theme';
export const THEMES = ['light', 'dark', 'contrast'];
const ThemeContext = createContext(null);

/** Read the stored preference, falling back to the OS setting on first visit. */
function initialTheme() {
  const stored = localStorage.getItem(STORAGE_KEY);
  if (stored === 'light' || stored === 'dark' || stored === 'contrast') return stored;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function ThemeProvider({ children }) {
  const [theme, setThemeState] = useState(initialTheme);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(STORAGE_KEY, theme);
  }, [theme]);

  const setTheme = useCallback((t) => setThemeState(THEMES.includes(t) ? t : 'light'), []);
  // light -> dark -> high contrast -> light
  const toggleTheme = useCallback(() => setThemeState((t) => THEMES[(THEMES.indexOf(t) + 1) % THEMES.length]), []);

  return (
    <ThemeContext.Provider value={{ theme, setTheme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export const useTheme = () => useContext(ThemeContext);
