# Roadmap

## Now

Nothing in progress.

## Next

- A small command to generate keys (`bunx`) when a consumer wants it outside code.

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

- 0.1.0: VAPID, `aes128gcm` encryption, send with typed outcomes, endpoint
  check, key tools and test helpers.
