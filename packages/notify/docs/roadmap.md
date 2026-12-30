# Roadmap

## Now

Nothing in progress.

## Next

- A real-browser round trip test of the Web Push flow.
- Native push (FCM and APNs) behind the same port, see Later.

## Later

- An app-wide default for quiet hours, once a user can opt out of it.
- Native push (FCM and APNs) behind the same port.
- Retries that honour `Retry-After` end to end.

## Not planned

- **Storing the notice in more than the app's own store.**
- **A dependency on an identity provider.** A recipient is `(iss, sub)`.

## Shipped

### A queue failure no longer hides a stored notice

When a delivery job cannot be enqueued, `notify()` still tries the others, then throws `enqueue-failed` with the `failedJobs` to enqueue again, so a retry does not notify the user twice.

### Delivery without Redis

`createInProcessDispatcher` delivers in the app's own process, held pushes, mail windows and digests included, for local development or a small install. It does not retry, and waiting jobs are lost when the process stops.

### Grouped mail

A type with `mail: { groupWithinMs }` mails once per window: the first notice opens a recipient's window, and the notices still unread at its close go out as one summary (or as the normal mail when a single one is left). A daily digest and `mail: { immediate: true }` take precedence.

### Daily mail digest

A recipient's `mailDigest` (`{ hour, timeZone }`, DST-safe) turns their mail into one mail a day listing the notices held since the last one; a type with `mail: { immediate: true }` is still mailed at once. In-app and push are unaffected. Redis sends it from one delayed job per recipient and day; the MongoDB store claims the notices atomically, so none is mailed twice.

### Channel gate

`allowChannel` on `createNotify` lets an app switch push and mail off per type (an organisation-level setting) at delivery time while the in-app notice stays. `preferences.get` reports `disabledBy` so a UI can grey the channel out; the user's own choice is kept.

### Quiet hours and push grouping

A recipient's quiet hours (`preferences.update(..., { quietHours })`, windows across midnight, DST-safe) and a per-type grouping window (`push.groupWithinMs`) hold a push and send it once, grouped when several are still unread. In-app and mail are never held. Redis releases it with a delayed job; the MongoDB store keeps the claim atomically.

### 0.1.0

Notifications in one flow: the catalogue and the service, the Web Push sender, background delivery on Redis queues, a GraphQL recipe and the UI wiring guide. The MongoDB store ships as `@softistx/notify-mongo`.
