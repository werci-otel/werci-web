# Changelog

Each version is a tag of this repo. The compiled files of a version are in `dist/` at its tag, and attached to its
GitHub release.

## 0.3.1 (2026-12-07)

- The SDK's console logs, warnings and error messages, and the type descriptions in `index.d.ts`, are now in
  English. No change in behaviour.

## 0.3.0 (2026-12-03)

- Session replay is uploaded to Werci in segments of about 5 seconds and played in the dashboard on the session's
  page. Sampling per session (`replaySampleRate`, `replayErrorOnly`, `errorReplaySampleRate`), shared by all its pages
  and tabs.
- Performance guard: snapshots are taken when the browser is idle; replay turns itself off on a page where one takes
  over 50 ms. Memory and the upload queue are capped.
- Emails, phone numbers, tokens and `Bearer` values are masked in console and network events before they are kept or
  sent.

## 0.2.4 (2026-11-29)

- Console and network in the replay (`replayConsolePlugin`, `replayNetworkPlugin`), with sensitive headers masked and
  bodies off by default.

## 0.2.3 (2026-11-28)

- Full stack traces on errors, and a warning when `serviceVersion` is missing or not a release version.
