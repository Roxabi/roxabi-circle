/**
 * Product identity: the one place that names and brands this App.
 * Colors, radius and fonts live beside it in `tokens.css` (the Kit theme recipe).
 */
export type Identity = {
  /** Display name in the sidebar, on the sign-in page and in the document title. */
  name: string
  /** Optional logo URL, for example a file under `public/`. Without it, the name's initial is shown. */
  logo?: string
  /** Browser storage keys owned by this App. `public/theme-boot.js` repeats the theme key. */
  storageKeys: { theme: string; locale: string; organization: string }
}

export const identity: Identity = {
  name: 'Starter Web Shell',
  storageKeys: {
    theme: 'starter-web-shell.theme',
    locale: 'starter-web-shell.locale',
    organization: 'starter-web-shell.organization',
  },
}
