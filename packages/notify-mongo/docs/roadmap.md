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

### Grouped mail

`mailHold: 'group'` on a notice and the atomic claim of a mail window (`findHeldMail`, `claimHeldMail`), served by the existing `recipientMailHeld` index. The validator changed: re-run `syncNoticeStore` at the deploy.

### MongoDB Node driver 8

The `mongodb` peer is `>=7.0.0 <9`, so driver 7 and driver 8 both work. Driver 8 needs `@softistx/mongo` 0.36.0 or later.

### Daily mail digest

`mailDigest` in the preferences document, `mailHold` and `mailedWith` on a notice (optional, so older documents stay valid), the atomic claim of a digest's notices, and two partial indexes (`recipientMailHeld`, `recipientMailedBy`). Re-run `syncNoticeStore` at the deploy.

### Quiet hours and push grouping

`quietHours` in the preferences document, `pushHold` and `pushedWith` on a notice, the atomic claim of held notices, and two partial indexes (`recipientHeld`, `recipientCarriedBy`). Re-run `syncNoticeStore` at the deploy.

### 0.1.0

The MongoDB store for `@softistx/notify`: notices, preferences and push subscriptions, with their indexes, an optional partition and a `syncNoticeStore` deployment step.
