---
name: use-notify
description: >-
  Wire and use @softistx/notify and its sibling packages in an application:
  pick the package by need (Web Push sender, notification service, MongoDB
  or PostgreSQL store, Redis queues), install the right peers, and respect the contract (an
  absence is null, a failure throws StoreFailure, recipients keyed by
  (iss, sub)). This is the index: the packages ship the detail. Use when an
  app depends on any @softistx/notify, @softistx/notify-mongo,
  @softistx/notify-sql or @softistx/push package; when it adds an in-app notification centre, Web Push
  or notification preferences; or when an error mentions notify, push or
  StoreFailure.
---

# Skill: Use the notify packages

This skill is the index: which package, which peers, which invariants. The
detail lives in what each package ships, and **the installed copy is the one
that matches the app's version**. Read it there, never from memory.

```
node_modules/@softistx/<pkg>/README.md                    API and Traps sections: read before writing code
node_modules/@softistx/<pkg>/docs/README.md               every guide, and when to read it
node_modules/@softistx/<pkg>/docs/troubleshooting.md      an error, with its fix
```

Pick the package by need:

| Need | Package | Read first |
| --- | --- | --- |
| Web Push sender, VAPID key file, `push-keys` CLI | `@softistx/push` | its `docs/guide/sending.md` |
| Notices, preferences, delivery, queues (`./redis`), fakes (`./testing`) | `@softistx/notify` | its `docs/guide/wiring.md` |
| MongoDB store | `@softistx/notify-mongo` | its `docs/guide/wiring.md` |
| PostgreSQL store | `@softistx/notify-sql` | its `docs/guide/wiring.md` |

Peers to install with them: `@softistx/mongo`, `mongodb` and `zod` for the
MongoDB store; `@softistx/sql` and `zod` for the PostgreSQL one; `@softistx/redis` and `zod` for `./redis`. One copy of each package at
run time (`StoreFailure` and `NotifyError` are tested with `instanceof`).

`references/packages.md` (generated) lists every package with its entry points,
peers and the docs it ships.

## The core, `@softistx/notify`

`createNotify({ catalogue, store, dispatcher, render, recipients, push?, mail?,
baseUrl?, ... })` is the one service. Wire it like this, and keep to these:

- **Ports, not packages.** `store` is a `NoticeStore` (`@softistx/notify-mongo`,
  `@softistx/notify-sql`,
  or `createMemoryStore()` from `@softistx/notify/testing`); `push` is
  `{ sender, keys }` where `sender` is `@softistx/push`'s
  `createWebPushSender(...)` result as is and `keys` is a key-ring (`{ current:
  { kid, publicKey } }`) or `null` while no VAPID key exists; `mail` is a
  `@softistx/mail` `Mailer`. The core imports none of them.
- **`keys.current` is read on every call.** Pass the ring itself, never a copy,
  so a rotation is seen without a restart.
- **`mail` needs `baseUrl`**, the app's https origin: a mail link is
  `new URL(href, baseUrl)`. `render` returns an app path (`/inbox`) as `href`
  on every channel; anything else is refused (`invalid-url`).
- **Refuse bad endpoints.** Pass `checkEndpoint: (e) => checkEndpoint(e,
  { allowedHosts })` with `@softistx/push`'s `checkEndpoint`.
- **Preview rule.** A notice shows its content on push and mail only when the
  user turned previews on (or never chose and `defineNotices` has
  `showPreviews: true`) and the type is not `sensitive`; otherwise `render`
  gets `preview: false` and must word a generic notice.
- **An organisation-level switch is `allowChannel`.** An optional port asked at
  delivery time for push and mail, never in-app; `false` skips the channel,
  a throw fails closed (`channel-gate-failed` warning). `preferences.get`
  reports `disabledBy` so a UI greys the channel out; the user's own choice is
  kept. Never rewrite stored preferences to emulate it.
- **Queue workers call the seams.** `planDelivery(noticeId)` says what to send;
  enqueue `deliverPush(noticeId, subscriptionId)` per subscription and
  `deliverMail(noticeId)`. `deliver` runs the whole plan and re-sends a channel
  that already went out when retried.
- **A store passes `describeNoticeStore`** from `@softistx/notify/testing`
  (with its `breakStore` option when the adapter can be broken).

## Other pieces, where they are documented

- **App wiring end to end** (catalogue, store, queues, key file, mail,
  service, workers): `@softistx/notify`'s `docs/guide/wiring.md`.
- **Preferences, sensitive types and locked channels, quiet hours and
  grouped pushes, daily mail digest, grouped mail** (`quietHours`,
  `push.groupWithinMs`, `mailDigest`, `mail: { immediate }`,
  `mail: { groupWithinMs }`; a MongoDB deploy
  re-runs `syncNoticeStore`, a PostgreSQL one adds the migration a release
  names): its `docs/guide/preferences.md`. **Key rotation:** `docs/guide/key-rotation.md`
  (`push-keys generate|rotate|prune|public`, `loadVapidKeyFile`).
- **Background delivery:** `docs/guide/redis.md` (`createRedisDispatcher`,
  `startNotifyWorkers`, `onFailed`, job ids).
- **GraphQL:** a recipe, not a package: `docs/graphql.md` has the SDL and the
  resolvers (`notices`, `markNoticesRead`, `markNoticesSeen`, `subscribePush`,
  `unsubscribePush`, `notificationPreferences`,
  `updateNotificationPreferences`; `NotificationChannel` is `IN_APP | PUSH |
  MAIL`, mapped to `inApp | push | mail`).
- **UI:** `docs/ui.md`: the `@softistx/alxia-react-router` worker's push
  helpers and `usePushSubscription`, `@softistx/material`'s `NotificationBell`
  and `NotificationPreferencesGrid`. The grid takes `locked` as a record of
  reasons; the core's `locked` is an array on the catalogue.
- **An error or a refused delivery:** `docs/troubleshooting.md` of the package
  that threw.
