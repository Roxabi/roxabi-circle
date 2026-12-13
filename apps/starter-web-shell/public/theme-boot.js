// Applies the stored theme before React mounts. Keep the key equal to
// identity.storageKeys.theme in src/identity/identity.ts.
;(() => {
  try {
    const theme = localStorage.getItem('starter-web-shell.theme') || 'system'
    const dark =
      theme === 'dark' ||
      (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
    document.documentElement.classList.toggle('dark', dark)
  } catch {
    // Storage or media queries may be unavailable; ThemeProvider applies the theme on mount.
  }
})()
