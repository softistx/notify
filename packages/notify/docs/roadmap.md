# Roadmap

## Now

- **v0: notifications in one flow.** The catalogue and the service, the Web Push
  sender, the MongoDB store, background delivery on Redis queues, a GraphQL
  recipe and the UI wiring guide (in review, not released yet).

## Next

Nothing yet.

## Later

- Native push (FCM and APNs) behind the same port.
- Daily digests.
- Retries that honour `Retry-After` end to end.

## Not planned

- **Storing the notice in more than the app's own store.**
- **A dependency on an identity provider.** A recipient is `(iss, sub)`.

## Shipped

Nothing yet: the first release comes with the rest of the family.
