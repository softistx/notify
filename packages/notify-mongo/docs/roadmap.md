# Roadmap

## Now

Nothing in progress.

## Next

- **Retention (TTL) for notices.** A `ttl` option that expires old notices, so the collection does not grow without bound.

## Later

Nothing yet.

## Not planned

- **Running `syncNoticeStore` at request time.** Creating indexes is a deployment step.

## Shipped

### 0.1.0

The MongoDB store for `@softistx/notify`: notices, preferences and push subscriptions, with their indexes, an optional partition and a `syncNoticeStore` deployment step.
