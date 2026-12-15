# @kit/starter-web-shell

An opt-in web starter with an application shell, generated with `create-product --web-shell`. It composes `@kit/ui`, `@kit/i18n` and `@kit/api-client`; it carries no Example App code and no brand. The API enforces authorization; the shell is not a security boundary.

The shell provides sign-in and sign-out, an Organization switcher, sidebar navigation defined by the App, theme and language choices, and loading, error and not-found pages. The sidebar becomes a sheet on narrow screens. Use `apps/starter-web` (`--web`) for a single-page starting point instead.

## Local development

Run `@kit/starter-api` on port 8787, with its database and authentication configured as described in its README. Then run `bun run --filter @kit/starter-web-shell dev`. Vite proxies `/api` to `http://127.0.0.1:8787`; deploy the SPA and API on the same origin or configure a suitable reverse proxy. Browser requests use session cookies. Do not put credentials in source.

- Test: `bun run --filter @kit/starter-web-shell test`
- Typecheck: `bun run --filter @kit/starter-web-shell typecheck`
- Build: `bun run --filter @kit/starter-web-shell build`

## Identity

`src/identity/` is the one place that names and brands the App:

- `identity.ts`: display name, optional logo URL (for example a file under `public/`) and the App's browser storage keys. `public/theme-boot.js` repeats the theme key so the stored theme applies before React mounts; keep both equal.
- `tokens.css`: Product tokens following the [theme recipe](../../docs/kit/ui-kit.md#product-theme-recipe), light values on `:root` and dark values on `.dark`. `src/index.css` imports `@kit/ui/base.css` (system fonts), then this file; import Product fonts between them.

Interface text lives in `src/messages/`. Catalog keys are the locales; keep a single catalog to hide the language switcher.

## Pages and navigation

Add a page under `src/pages/`, register its route below the shell layout in `src/router.tsx`, then list it in `src/navigation.tsx`, which defines the sidebar sections and items. Navigation is never authorization. Pages below the shell read the session with `useSignedInSession()` and the current Organization with `useActiveOrganization()`. Overview and Members are neutral samples to replace.

## Organization data

The active Organization is one of the session's active memberships, remembered in the browser; a remembered ID outside them is ignored, and a suspended Organization is not offered. Switching Organization cancels every App query except the session, discards late responses, drops cached App data and remounts the page, so data for the previous Organization is refetched before it is shown again. Key every Organization query with `organizationQueryKey(organizationId, ...)` and send that same Organization in the request, as `src/pages/members.tsx` does. Sign-in and sign-out clear the whole cache.

An App query that receives 401 rechecks the session; an expired session returns to sign-in. A failed background refetch keeps the loaded session.

## API contract

The App uses `POST /api/auth/sign-in/email` with `{ email, password }`, `POST /api/auth/sign-out`, authenticated `GET /api/me` and `GET /api/orgs/:orgId/members`. The identity response must satisfy `@kit/api-client/me`'s `parseMe` contract; Organizations come from its `orgs`. Authentication failures return 401; other failures remain visible and do not masquerade as sign-out. Cookie, origin and CSRF configuration must match the API deployment.

## Limits

- No sign-up, password recovery, invitation or Organization creation screens. The starter API offers email sign-up when `ALLOW_PUBLIC_SIGNUP=true` and none of the others; add the screens and the routes they need.
- No delegated sessions (impersonation or Organization representation) and no Platform Role screens.
- Locale is stored in the browser, not in the URL. The theme boot script is an external file; adapt it if a content security policy forbids it.
- The member list shows user IDs and roles, as returned by the starter API.

## Rename map

`create-product --web-shell` copies this App to `apps/<product>-web` and renames `starter-web-shell` to `<product>-web` in `package.json`, `vitest.config.ts`, this README, `src/identity/identity.ts` and `public/theme-boot.js`, `starter-api` to `<product>-api` in this README, and the display name `Starter Web Shell` to `<product>` in `src/identity/identity.ts` and this README. If the API App is renamed, retain the API contract and proxy alignment.
