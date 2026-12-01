# krab

This template should help get you started developing with Vue 3 in Vite.

## Recommended IDE Setup

[VS Code](https://code.visualstudio.com/) + [Vue (Official)](https://marketplace.visualstudio.com/items?itemName=Vue.volar) (and disable Vetur).

## Recommended Browser Setup

- Chromium-based browsers (Chrome, Edge, Brave, etc.):
  - [Vue.js devtools](https://chromewebstore.google.com/detail/vuejs-devtools/nhdogjmejiglipccpnnnanhbledajbpd)
  - [Turn on Custom Object Formatter in Chrome DevTools](http://bit.ly/object-formatters)
- Firefox:
  - [Vue.js devtools](https://addons.mozilla.org/en-US/firefox/addon/vue-js-devtools/)
  - [Turn on Custom Object Formatter in Firefox DevTools](https://fxdx.dev/firefox-devtools-custom-object-formatters/)

## Type Support for `.vue` Imports in TS

TypeScript cannot handle type information for `.vue` imports by default, so we replace the `tsc` CLI with `vue-tsc` for type checking. In editors, we need [Volar](https://marketplace.visualstudio.com/items?itemName=Vue.volar) to make the TypeScript language service aware of `.vue` types.

## Customize configuration

See [Vite Configuration Reference](https://vite.dev/config/).

## Project Setup

```sh
npm install
```

### Compile and Hot-Reload for Development

```sh
npm run dev
```

### Type-Check, Compile and Minify for Production

```sh
npm run build
```

### Lint with [ESLint](https://eslint.org/)

```sh
npm run lint
```

## Hospedagem no Render

- **Backend (Web Service)** com diretório raiz `server`, build `npm ci`, start `npm start` e health check `/health`. Use Node 24. Configure `NODE_ENV=production`, `SUPABASE_URL`, `SUPABASE_ANON_KEY` e `CORS_ORIGIN` com a origem HTTPS exata do frontend. O Render fornece `PORT`.
- **Frontend (Static Site)** com build `npm ci && npm run build`, publicação de `dist` e rewrite de `/*` para `/index.html`. Configure `VITE_API_URL` com a URL HTTPS pública do backend antes do build.
- No Supabase Auth, quando a hospedagem for autorizada, configure a Site URL HTTPS do frontend e a URL HTTPS terminada em `/login` para confirmação de e-mail. Mantenha TOTP com cadastro e verificação habilitados.
