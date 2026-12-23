---
'@softistx/notify-mongo': minor
---

The store holds and claims a mail window's notices (`mailHold: 'group'`, `findHeldMail`, `claimHeldMail`), for `@softistx/notify`'s `mail.groupWithinMs`. The notice validator changed: run `syncNoticeStore` at the deploy. No data migration.
