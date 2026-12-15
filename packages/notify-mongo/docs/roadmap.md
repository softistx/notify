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

### Daily mail digest

`mailDigest` in the preferences document, `mailHold` and `mailedWith` on a notice (optional, so older documents stay valid), the atomic claim of a digest's notices, and two partial indexes (`recipientMailHeld`, `recipientMailedBy`). Re-run `syncNoticeStore` at the deploy.

### Quiet hours and push grouping

`quietHours` in the preferences document, `pushHold` and `pushedWith` on a notice, the atomic claim of held notices, and two partial indexes (`recipientHeld`, `recipientCarriedBy`). Re-run `syncNoticeStore` at the deploy.

### 0.1.0

The MongoDB store for `@softistx/notify`: notices, preferences and push subscriptions, with their indexes, an optional partition and a `syncNoticeStore` deployment step.
