# Roadmap

Where `@softistx/notify` is heading. It shows a direction, not a commitment: there are no dates here, and the only number is the version something shipped in.

## Now

**v0.1: notifications in one flow.** An app records a notice once and its users get it where they chose: the in-app centre, Web Push on their devices, or e-mail, per notice type and channel. Web Push is built in (VAPID and encrypted payloads, no third-party service). Delivery runs in the background with retries, and dead subscriptions are cleaned up. Sensitive notices show only a generic title on a locked screen, and every user can turn previews off. Ships with a MongoDB store, Redis queues and a GraphQL recipe that works with ready-made bell, opt-in card and preferences grid components.

## Next

Nothing yet.

## Later

- Native push (FCM and APNs) behind the same port.
- Daily digests.
- Retries that honour `Retry-After`.

## Not planned

Nothing yet.
