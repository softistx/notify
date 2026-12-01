---
name: use-notify
description: >-
  Wire and use @softistx/notify and its sibling packages in an application:
  pick the package by need (Web Push sender, notification service, MongoDB
  store, Redis queues), install the right peers, and respect the contract (an
  absence is null, a failure throws StoreFailure, recipients keyed by
  (iss, sub)). This is the index: the packages ship the detail. Use when an
  app depends on any @softistx/notify, @softistx/notify-mongo or
  @softistx/push package; when it adds an in-app notification centre, Web Push
  or notification preferences; or when an error mentions notify, push or
  StoreFailure.
---

# Skill: Use the notify packages

This skill is the index: which package, which peers, which invariants. The
detail lives in what each package ships, and **the installed copy is the one
that matches the app's version**. Read it there, never from memory.

```
node_modules/@softistx/<pkg>/README.md                    API and Traps sections: read before writing code
node_modules/@softistx/<pkg>/docs/README.md               every guide, and when to read it
```

`references/packages.md` (generated) lists every package with its entry points,
peers and the docs it ships.

TODO: the choice table, the wiring and the traps are written in
softistx/notify#8.
