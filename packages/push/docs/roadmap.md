# Roadmap

## Now

- VAPID, `aes128gcm` encryption, send with typed outcomes, endpoint check, key tools and test helpers (in review, not released yet).
- A key ring: a `0600` key file, rotation, and a `push-keys` command (slice S3 of `softistx/notify`).

## Next

- Nothing planned beyond the family's first release.

## Later

- Optional `aesgcm` (legacy) encoding, only if a consumer must reach an old push
  service.

## Not planned

- **Storing subscriptions, queueing or retrying.** The sender returns an outcome;
  persistence and retry policy belong to the application.
- **Resolving the endpoint's address.** `checkEndpoint` judges the URL text; it
  does not resolve names.
- **Following redirects.** A push service has no reason to redirect.

## Shipped

Nothing yet: the first release comes with the rest of the family.
