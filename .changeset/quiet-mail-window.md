---
'@softistx/notify': minor
---

`mail.groupWithinMs` on a notice type groups its mail: the first held notice opens one window per recipient, and when it closes the notices still unread go out as one summary mail (the normal mail when one is left, none when all were read). A daily `mailDigest` and `mail.immediate` take precedence; a type cannot have both `immediate` and `groupWithinMs`.

A custom `NoticeStore` must implement `findHeldMail` and `claimHeldMail`. With MongoDB, take `@softistx/notify-mongo` with this release and run `syncNoticeStore` before using the option.
