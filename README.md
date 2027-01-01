# notify

Notifications in one flow for Bun apps: an in-app centre, Web Push built in (VAPID, encrypted payloads, no third-party service) and mail, delivered per notice type and channel.

| Package | What it is |
| --- | --- |
| [`@softistx/push`](packages/push/README.md) | The Web Push sender (VAPID, `aes128gcm`), a key file and its `push-keys` CLI. No runtime dependency. |
| [`@softistx/notify`](packages/notify/README.md) | The service: catalogue, preferences, in-app notices, delivery, Redis queues (`./redis`) and test fakes (`./testing`). |
| [`@softistx/notify-mongo`](packages/notify-mongo/README.md) | The MongoDB store for the service. |
| [`@softistx/notify-sql`](packages/notify-sql/README.md) | The PostgreSQL store for the service. |

Start with [wiring an app end to end](packages/notify/docs/guide/wiring.md). The plan is in [`docs/roadmap.md`](docs/roadmap.md).

Work in progress: nothing is published yet.
