# Roadmap

## Now

Nothing in progress.

## Next

- A real-browser round trip test of the Web Push flow.
- Native push (FCM and APNs) behind the same port, see Later.

## Later

- Native push (FCM and APNs) behind the same port.
- Daily digests.
- Retries that honour `Retry-After` end to end.

## Not planned

- **Storing the notice in more than the app's own store.**
- **A dependency on an identity provider.** A recipient is `(iss, sub)`.

## Shipped

### 0.1.0

Notifications in one flow: the catalogue and the service, the Web Push sender, background delivery on Redis queues, a GraphQL recipe and the UI wiring guide. The MongoDB store ships as `@softistx/notify-mongo`.
