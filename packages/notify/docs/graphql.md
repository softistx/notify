# GraphQL recipe

This is a recipe, not a package: the SDL and the resolvers below sit in your
API and call the service from `createNotify`. They use the names the house
GraphQL convention expects: `notices`, `markNoticesRead`, `markNoticesSeen`,
`subscribePush`, `unsubscribePush`, `notificationPreferences` and
`updateNotificationPreferences`. Every field is the viewer's own: the recipient
is read from the session, never from an argument.

## SDL

`DateTime` must parse to a `Date` (for example `DateTimeResolver` from `graphql-scalars`): `markNoticesSeen` hands it to `markSeen` as is.

```graphql
scalar DateTime

enum NotificationChannel {
  IN_APP
  PUSH
  MAIL
}

type Notice {
  id: ID!
  type: String!
  title: String!
  body: String
  href: String
  createdAt: DateTime!
  readAt: DateTime
}

type NoticeEdge {
  cursor: String!
  node: Notice!
}

type NoticePageInfo {
  hasNextPage: Boolean!
  endCursor: String
}

type NoticeConnection {
  edges: [NoticeEdge!]!
  pageInfo: NoticePageInfo!
  unreadCount: Int!
  seenUpTo: DateTime
}

type PushDevice {
  id: ID!
  endpoint: String!
}

type PushAvailability {
  available: Boolean!
  publicKey: String
  kid: String
}

type NotificationPreference {
  type: String!
  channel: NotificationChannel!
  enabled: Boolean!
}

type QuietHours {
  "HH:MM, 24 hours, in the time zone"
  start: String!
  end: String!
  "IANA time zone, e.g. America/New_York"
  timeZone: String!
}

input QuietHoursInput {
  start: String!
  end: String!
  timeZone: String!
}

type MailDigest {
  "HH:MM, 24 hours, in the time zone"
  hour: String!
  "IANA time zone, e.g. America/New_York"
  timeZone: String!
}

input MailDigestInput {
  hour: String!
  timeZone: String!
}

type DisabledChannel {
  type: String!
  channel: NotificationChannel!
}

type NotificationPreferences {
  preferences: [NotificationPreference!]!
  showPreviews: Boolean!
  "Channels the organisation switched off (view.disabledBy); grey them out"
  disabledChannels: [DisabledChannel!]!
  "null: no quiet hours"
  quietHours: QuietHours
  "null: mail at once, no daily digest"
  mailDigest: MailDigest
  push: PushAvailability!
}

input NotificationPreferenceInput {
  type: String!
  channel: NotificationChannel!
  "null clears the choice, back to the default"
  enabled: Boolean
}

input PushSubscriptionInput {
  endpoint: String!
  expirationTime: Float
  keys: PushKeysInput!
  userAgent: String
}

input PushKeysInput {
  p256dh: String!
  auth: String!
}

type Query {
  notices(first: Int! = 20, after: String, unread: Boolean): NoticeConnection!
  notificationPreferences: NotificationPreferences!
}

type Mutation {
  "No ids marks every unread notice read. Returns how many changed."
  markNoticesRead(ids: [ID!]): Int!
  "The bell was opened: everything up to this time was seen. Reads nothing."
  markNoticesSeen(upTo: DateTime!): Boolean!
  subscribePush(subscription: PushSubscriptionInput!): PushDevice!
  unsubscribePush(endpoint: String!): Boolean!
  updateNotificationPreferences(
    preferences: [NotificationPreferenceInput!]
    showPreviews: Boolean
    "null clears the window; leaving it out changes nothing"
    quietHours: QuietHoursInput
    "null clears the digest (mail at once); leaving it out changes nothing"
    mailDigest: MailDigestInput
  ): NotificationPreferences!
}
```

The preferences travel as a list of `(type, channel, enabled)` rows rather than
a nested object, so the schema does not change when the catalogue gains a type.
Subscription keys are write-only: nothing in the schema returns them.

## Resolvers

The channel enum maps to the core's ids; the rest is the service's own
surface. `viewer(context)` stands for your session read and throws when
nobody is signed in.

```ts
import { NotifyError, type ChannelId, type Notify, type Recipient } from '@softistx/notify';
import { GraphQLError } from 'graphql';

const TO_CHANNEL = { IN_APP: 'inApp', PUSH: 'push', MAIL: 'mail' } as const;
const FROM_CHANNEL = { inApp: 'IN_APP', push: 'PUSH', mail: 'MAIL' } as const;

declare function viewer(context: { notify: Notify }): Recipient; // your session: { iss, sub }

/** A refusal of the service becomes a typed GraphQL error. */
async function refusing<T>(run: () => Promise<T>): Promise<T> {
	try {
		return await run();
	} catch (error) {
		if (error instanceof NotifyError) {
			throw new GraphQLError(error.message, { extensions: { code: error.code } });
		}
		throw error; // StoreFailure and the rest stay internal errors
	}
}

type Context = { notify: Notify };

export const resolvers = {
	Query: {
		notices: async (_: unknown, args: { first: number; after?: string | null; unread?: boolean | null }, context: Context) => {
			const page = await context.notify.notices.list(viewer(context), {
				first: Math.min(args.first, 50),
				...(args.after ? { after: args.after } : {}),
				...(args.unread ? { unread: true } : {}),
			});
			return {
				edges: page.items.map((node) => ({ cursor: node.id, node })),
				pageInfo: page.pageInfo,
				unreadCount: page.unreadCount,
				seenUpTo: page.seenUpTo,
			};
		},

		notificationPreferences: async (_: unknown, __: unknown, context: Context) =>
			preferencesPayload(await context.notify.preferences.get(viewer(context))),
	},

	Mutation: {
		// `ids` omitted or null: every unread notice.
		markNoticesRead: (_: unknown, args: { ids?: string[] | null }, context: Context) =>
			context.notify.markRead(viewer(context), args.ids ?? 'all'),

		markNoticesSeen: async (_: unknown, args: { upTo: Date }, context: Context) => {
			await context.notify.markSeen(viewer(context), args.upTo);
			return true;
		},

		subscribePush: (_: unknown, args: { subscription: Parameters<Notify['subscribePush']>[1] }, context: Context) =>
			refusing(() => context.notify.subscribePush(viewer(context), args.subscription)),

		unsubscribePush: (_: unknown, args: { endpoint: string }, context: Context) =>
			context.notify.unsubscribePush(viewer(context), args.endpoint),

		updateNotificationPreferences: async (
			_: unknown,
			args: {
				preferences?: { type: string; channel: keyof typeof TO_CHANNEL; enabled?: boolean | null }[] | null;
				showPreviews?: boolean | null;
				quietHours?: { start: string; end: string; timeZone: string } | null;
				mailDigest?: { hour: string; timeZone: string } | null;
			},
			context: Context,
		) => {
			const value: Record<string, Partial<Record<ChannelId, boolean | null>>> = {};
			for (const row of args.preferences ?? []) {
				(value[row.type] ??= {})[TO_CHANNEL[row.channel]] = row.enabled ?? null;
			}
			const view = await refusing(() =>
				context.notify.preferences.update(viewer(context), {
					value,
					...(args.showPreviews == null ? {} : { showPreviews: args.showPreviews }),
					// undefined leaves it, null clears it
					...(args.quietHours === undefined ? {} : { quietHours: args.quietHours }),
					...(args.mailDigest === undefined ? {} : { mailDigest: args.mailDigest }),
				}),
			);
			return preferencesPayload(view);
		},
	},
};

/** The core's `PreferencesView` as the schema's rows. */
function preferencesPayload(view: Awaited<ReturnType<Notify['preferences']['get']>>) {
	return {
		preferences: Object.entries(view.value).flatMap(([type, channels]) =>
			(Object.entries(channels) as [ChannelId, boolean][]).map(([channel, enabled]) => ({
				type,
				channel: FROM_CHANNEL[channel],
				enabled,
			})),
		),
		disabledChannels: Object.entries(view.disabledBy).flatMap(([type, channels]) =>
			(Object.keys(channels ?? {}) as ChannelId[]).map((channel) => ({
				type,
				channel: FROM_CHANNEL[channel],
			})),
		),
		showPreviews: view.showPreviews,
		quietHours: view.quietHours,
		mailDigest: view.mailDigest,
		push: view.push,
	};
}
```

Notes:

- `markNoticesRead(ids)` with no `ids` marks every unread notice; an empty list
  marks none.
- `enabled: null` clears an override. A write to a channel the catalogue locks
  is refused whole with the code `channel-locked`, and a type or channel the
  catalogue does not know with `unknown-type`.
- `subscribePush` answers `push-unavailable` while no VAPID key exists and
  `invalid-subscription` for a malformed, non-https or refused endpoint, or
  keys of the wrong size.
- `notices` returns the cursor as the notice id; pass the last `endCursor`
  back as `after`.
- Cap `first` in the resolver, as above: the core does not.
- Mark the three notice-reading fields and every mutation as authenticated in
  your guard layer (a notice is private to its recipient).
- Do not log `subscription.keys`.

## The preferences a UI needs besides the view

The view carries the effective choices only. A UI that shows locks and
sensitive types reads them from the catalogue, which is code: expose it with a
small query of your own (a list of `{ type, sensitive, locked }`), or ship it
as constants to the client. [ui.md](ui.md#preferences-grid) shows the mapping.
