# Werci Web SDK

The Werci Web SDK sends your site's errors, failed requests, Web Vitals, page loads, user actions and session replays
to the Werci dashboard, built on OpenTelemetry. This repo distributes it as compiled bundles: an npm package (ESM and
CommonJS with TypeScript types) and a single file for a `<script>` tag.

- Modern browsers (ES2020); works with React, Next.js, Vue, Angular, Svelte and plain HTML
- Latest version: **0.4.0** (each version is a tag of this repo)

| What it captures | How |
|---|---|
| Errors | Uncaught errors, unhandled promise rejections, failed HTTP calls (4xx/5xx and network drops), plus errors you report |
| Session replay | The user's screen recorded with rrweb, uploaded to Werci and played in the dashboard next to the session's errors; console and network can be added |
| Performance | Core Web Vitals (LCP, INP, CLS, FCP, TTFB), page loads, long tasks and resource timing |
| Traces | Every `fetch()` carries a W3C `traceparent` header, so your backend joins the same trace |
| User actions | Clicks, navigation and breadcrumbs, shown as the session's timeline |

## Contents

1. [Install](#1-install)
2. [Start the SDK](#2-start-the-sdk)
3. [Users](#3-users)
4. [Errors and breadcrumbs](#4-errors-and-breadcrumbs)
5. [Traces](#5-traces)
6. [Session replay](#6-session-replay)
7. [Privacy](#7-privacy)
8. [Configuration](#8-configuration)
9. [Check the integration](#9-check-the-integration)

## 1. Install

### npm, yarn or pnpm

Install a version tag of this repo:

```bash
npm install github:werci-otel/werci-web#0.4.0
```

The package name stays `werci-web`, so imports are the same as for the npm registry package.

### `<script>` tag

For static sites, WordPress or any page without a bundler, load the standalone file from jsDelivr, which serves this
repo's tags:

```html
<script src="https://cdn.jsdelivr.net/gh/werci-otel/werci-web@0.4.0/dist/werci.min.js"></script>
```

It defines `window.Werci`. You can also download `dist/werci.min.js` from the release and host it yourself.

**Updating:** change the tag (`#0.4.0` or `@0.4.0`) to the new version and reinstall. See [CHANGELOG.md](CHANGELOG.md).

## 2. Start the SDK

Werci gives every project an **ingest key** (`werci_pub_...`) on the project's settings page of the dashboard. Use one
project for staging and one for production. The key can only send data and ships inside the page, but keep it out of
chats and issues.

Call `Werci.init` once, as early as possible in your entry point (`main.ts`, `index.tsx`, the root layout):

```ts
import { Werci } from 'werci-web';

Werci.init({
  apiKey: 'werci_pub_YOUR_PROJECT_KEY',
  serviceName: 'my-store-web',     // your app's name in the dashboard
  serviceVersion: '1.4.0',         // your app's release: errors and replays are grouped by it
  environment: 'production',       // or 'staging', 'debug'
});
```

With a `<script>` tag:

```html
<script src="https://cdn.jsdelivr.net/gh/werci-otel/werci-web@0.4.0/dist/werci.min.js"></script>
<script>
  window.Werci.init({
    apiKey: 'werci_pub_YOUR_PROJECT_KEY',
    serviceName: 'my-store-web',
    environment: 'production',
  });
</script>
```

**Next.js and other server-rendered apps:** the SDK runs in the browser only, and importing it on the server fails
(`window is not defined`). Load it inside `useEffect`, which runs only in the browser, from a client component
rendered in the root layout:

```tsx
'use client';
import { useEffect } from 'react';

export function WerciInit() {
  useEffect(() => {
    import('werci-web').then(({ Werci }) =>
      Werci.init({ apiKey: process.env.NEXT_PUBLIC_WERCI_KEY!, serviceName: 'my-store-web' }),
    );
  }, []);
  return null;
}
```

Anywhere else, call `Werci` only from browser code (Nuxt: a `.client` plugin; SvelteKit: `onMount`).

**TypeScript:** the types are in the package. Keep `skipLibCheck: true` (the default in Vite and Next.js projects):
some OpenTelemetry typings reference Node's types.

- `init` returns a promise of `true` once the SDK runs. Without a key the SDK stays off, `init` resolves to `false` and
  the reason is printed in the console; your site is not affected.
- Every `Werci.*` function is safe to call at any time and never throws into your code.

## 3. Users

Attach the signed-in user, so issues and sessions can be filtered by account. Use your internal account ID:

```ts
Werci.setUser({ id: 'usr_100234' });

// On sign-out:
Werci.clearUser();
```

## 4. Errors and breadcrumbs

Uncaught errors and unhandled rejections are captured on their own. Report errors you catch, with context:

```ts
try {
  processPayment(orderId);
} catch (error) {
  Werci.captureException(error, { orderId });
}
```

Breadcrumbs add your own steps to the session's timeline, shown before an error:

```ts
Werci.addBreadcrumb({
  category: 'cart',
  message: 'Applied coupon',
  data: { coupon: 'SALE50' },
});
```

## 5. Traces

`fetch()` calls are traced on their own, and each request carries a W3C `traceparent` header: a backend instrumented
with OpenTelemetry continues the same trace. Wrap your own work in a span to time it:

```ts
const total = await Werci.trace('checkout.calculate_total', async () => {
  return calculateTotal(cart);
});
```

Requests to other origins only get the header if their CORS policy allows `traceparent`. Exclude URLs with
`ignoreUrls`.

## 6. Session replay

The SDK records the page with rrweb and uploads it in segments of about 5 seconds; watch it in the dashboard on the
session's page. Replay uses the same key as everything else.

Choose which sessions are recorded. The choice is made once per session and shared by all its pages and tabs:

| Setting | Recorded in full from the start | Other sessions |
|---|---|---|
| `replaySampleRate: 1.0` (default) | every session | — |
| `replaySampleRate: 0.1`, `replayErrorOnly: true` | 10% | keep a short buffer in memory, sent only if an error happens |
| `replaySampleRate: 0`, `replayErrorOnly: true` | none | as above: only sessions with an error are sent |
| `replaySampleRate: 0.1`, `replayErrorOnly: false` | 10% | nothing recorded |

Add the console and network to the replay (both off by default):

```ts
Werci.init({
  apiKey: 'werci_pub_YOUR_PROJECT_KEY',
  replayConsolePlugin: true,
  replayConsoleLevels: ['warn', 'error'],
  replayNetworkPlugin: true,
  replayNetworkAllowUrls: [/\/api\//],   // record only your API calls
});
```

Request and response bodies stay off unless you set `replayNetworkRecordRequestBody` or
`replayNetworkRecordResponseBody`.

**Performance guard.** Full-page snapshots are taken when the browser is idle. If one takes over 50 ms, replay turns
itself off on that page and the rest of the SDK keeps working. Memory and the upload queue are capped.

## 7. Privacy

Before anything leaves the browser, the SDK masks:

- emails, phone numbers and `?token=` values in URLs, console and network events (`redactPii`, on by default; add your
  own patterns with `customRedactRules`);
- values of `password`, `token`, `secret`, `api_key`, `authorization` and `cookie` keys in JSON and form bodies, and
  `Bearer` tokens;
- every input field in the replay (`replayMaskAllInputs`, on by default).

Text shown on the page is recorded as is. Add the `rr-mask` class to mask an element's text, or `rr-block` to leave it
out of the replay entirely.

## 8. Configuration

| Option | Default | What it does |
|---|---|---|
| `apiKey` | **required** | The project's ingest key (`werci_pub_...`) |
| `serviceName` | `'werci-web-app'` | Your app's name in the dashboard |
| `serviceVersion` | `'1.0.0'` | Your app's release |
| `environment` | `'production'` | Label of your site's environment: `production`, `staging`, `debug`. Does not change where data is sent |
| `sampleRate` | `1.0` | Share of telemetry sent, from `0` to `1` |
| `redactPii` | `true` | Mask emails, phone numbers and tokens (see Privacy) |
| `ignoreUrls` | `[]` | Requests not traced (strings or regular expressions) |
| `enableErrors` | `true` | Capture uncaught errors and unhandled rejections |
| `enableFetch` | `true` | Trace `fetch()` calls and add `traceparent` |
| `enableUserAction` | `true` | Capture clicks |
| `enableNavigation` | `true` | Capture page changes in single-page apps |
| `enableWebVitals` | `true` | Collect Core Web Vitals |
| `enableConsole` | `false` | Send `console.error` and `console.warn` as logs |
| `enableSessionReplay` | `true` | Record session replay |
| `replaySampleRate` | `1.0` | Share of sessions recorded in full |
| `replayErrorOnly` | `true` | Sessions not sampled keep a buffer sent on an error |
| `errorReplaySampleRate` | `1.0` | Of those, the share that keeps the buffer |
| `replayMaskAllInputs` | `true` | Mask every input in the replay |
| `replayConsolePlugin` | `false` | Add `console.*` to the replay |
| `replayNetworkPlugin` | `false` | Add `fetch` and XHR requests to the replay |
| `replayNetworkMaskedHeaders` | `authorization`, `cookie`, … | Headers shown as `[REDACTED]` |
| `debug` | `false` | Print the SDK's own logs in the browser console |

The full list, with types, is in [`dist/index.d.ts`](dist/index.d.ts) (`WerciConfig`).

## 9. Check the integration

1. Start your site with `debug: true` and open the browser console: the SDK logs that it started.
2. Throw a test error from the console: `setTimeout(() => { throw new Error('Werci test') })`.
3. In the dashboard, open your project: the error appears under **Errors**, and the visit under **Sessions** with its
   timeline and replay, within a minute.

Nothing arriving? Check the key and the project's environment filter, and that no ad blocker or Content Security
Policy blocks requests to the Werci ingest (`connect-src`).

## License

Apache License 2.0. See [LICENSE](LICENSE).
