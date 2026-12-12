# Killers Bot

A **private**, all-in-one Discord bot: moderation, economy + shop, leveling, tickets,
welcome/leave messages, antinuke, fun/interaction commands, and optional AI chat.

It is a single headless Node.js process — there is **no web dashboard and no localhost
settings page**. You configure it once through environment variables (`.env`), deploy it
to a Discord-bot hosting website, and watch it run from the host's console logs.

## Private servers only

Killers Bot only works in the servers listed in `ALLOWED_GUILD_IDS`:

- On startup it logs in, registers its slash commands **only** in those servers, and
  leaves every other server it is invited to.
- Every event handler (messages, interactions, joins, antinuke, tickets, ...) ignores
  guilds that are not on the list.

## Configuration (`.env`)

Copy `.env.example` to `.env` and fill it in. On a hosting site, enter the same values
in the host's **environment variables / secrets panel** instead (or upload `.env` if your
host supports files).

| Variable | Required | Description |
|---|---|---|
| `SECRET_BOT_KEY` | Yes | Your Discord bot token. (`DISCORD_TOKEN` also works as an alias.) |
| `ALLOWED_GUILD_IDS` | Yes | Comma-separated Discord server ID(s) the bot may run in. |
| `GEMINI_API_KEY` | No | Google Gemini key for AI chat. Empty = AI chat disabled. |

Note: `.env` syntax uses `=` — `SECRET_BOT_KEY=your_token` — **not** a colon.

### Getting your server ID

Discord Settings → Advanced → turn on **Developer Mode**, then right-click your
server icon → **Copy Server ID**.

### Discord Developer Portal setup

1. Create/open your application at <https://discord.com/developers/applications>.
2. Bot page: copy/reset the token → put it in `SECRET_BOT_KEY`. If your old token was
   ever committed to git or stored in this project's old `bot_data.db`, **reset it** —
   treat it as compromised.
3. Enable **Privileged Gateway Intents**: Server Members Intent + Message Content Intent.
4. Invite the bot to your server with the `bot` and `applications.commands` scopes.

## Run locally

**Prerequisites:** Node.js 22.5+ (the bot uses Node's built-in SQLite, so there are no native modules to compile)

```bash
npm install
# fill in .env (see above)
npm start
```

Logs (startup, command usage, errors) print to the console automatically.

## Deploy to a bot hosting website

1. Push this repo to GitHub (`git push` — `.env` and `bot_data.db` are gitignored,
   so no secrets are ever committed).
2. Create a new service/app on your host from the repo, and select **Node.js 22+**
   as the runtime version if your host offers a choice.
3. Set the environment variables (`SECRET_BOT_KEY`, `ALLOWED_GUILD_IDS`, optional
   `GEMINI_API_KEY`) in the host's panel.
4. Start command: the host runs `npm install` then starts the bot. If the host uses
   the common Pterodactyl/Wispbyte default startup (`node index.js`, `JS_FILE=index.js`),
   that works too — `index.js` is a small shim that loads `server.ts` via tsx.
   Alternatively set the startup command to `npm start`.
5. Watch the host console — Killers Bot logs its startup and activity there.

Data (economy balances, levels, tickets, settings, ...) is stored in a local SQLite
file, `bot_data.db`, which is created automatically on first run. It is gitignored;
note that free hosts may wipe it on redeploy.

## Commands

Run `/help` in Discord for the in-bot help pages. Highlights: `/ping`, `/kick`, `/ban`,
`/clear`, `/warn`, `/daily`, `/work`, `/balance`, `/shop`, `/buy`, `/rank`,
`/leaderboard`, `/ticket-setup`, `/antinuke setup`, `/setwelcomechannel`,
`/togglewelcome`, `/ai-toggle`, plus fun/interaction commands (`/hug`, `/joke`,
`/8ball`, ...) and more.

## Announcements, tickets & logs

- `/setup logs channel:` mirrors bot activity (command usage, errors, ticket and
  announcement events) into a channel you pick; `/setup logs-off` disables it.
- `/announcement help|create|edit|getid` posts and manages embed announcements
  (each one gets a numeric ID you can reuse for edits).
- `/tickets create|close|claim|add|tag|information` — ticket channels with staff
  claiming, adding users, and role/user tags that get pinged on new tickets.

## AI chat that can act + autosetup

AI is **off by default**. An admin enables it in a channel with
`/ai setupchannel channel:`, can set the server's AI personality with
`/ai personalise instructions:` and a per-server fallback Gemini key with
`/ai fallback-api key:` (used only when the host `.env` has no `GEMINI_API_KEY`).

In an AI channel, the bot can also *run actions for a user* (kick/ban/timeout/warn,
clear messages, lock/slowmode channels, give/remove roles, create/edit
channels/categories, post messages/embeds, check balances) — but only when:

1. the user has opted in with `/ai-consent enabled:true`, and
2. the user personally has the Discord permission for that action.

Every tool call is re-checked server-side; the bot executes with its own account
(Discord bots cannot literally impersonate users), so role hierarchy still applies.

`/autosetup` (admin only) builds server structure: `logs`, `announcement`,
`welcome`, and `leave` create and wire up those channels/features; `channel name:`
creates a channel (optionally with an AI-written intro); and
`upgrade scope:channel|category|server` lets the AI plan and perform the setup
with its tools — restricted to the target channel/category when one is picked.
The fallback key and consent settings are stored in `bot_data.db` (gitignored) —
keep your host files private.
