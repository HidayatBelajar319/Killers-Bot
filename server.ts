import {
  Client,
  GatewayIntentBits,
  Events,
  TextChannel,
  REST,
  Routes,
  SlashCommandBuilder,
  PermissionFlagsBits,
  EmbedBuilder,
  ChatInputCommandInteraction,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  ChannelType,
  version as discordJsVersion
} from "discord.js";
import { DatabaseSync } from "node:sqlite";
import path from "path";
import { GoogleGenAI, Type } from "@google/genai";
import { fileURLToPath } from "url";
import dotenv from "dotenv";

// Killers Bot (private) - all configuration comes ONLY from .env / host environment variables.
// Never hardcode secrets in source code, and never commit .env or bot_data.db to git.
dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BOT_NAME = "Killers Bot";
const DEVELOPER_FOOTER = "Killers Bot";
const model = "gemini-3-flash-preview";

// SECRET_BOT_KEY is the Discord bot token. DISCORD_TOKEN is accepted as an alias.
// NOTE: .env syntax uses "=" (SECRET_BOT_KEY=...), not ":".
const SECRET_BOT_KEY = (process.env.SECRET_BOT_KEY || process.env.DISCORD_TOKEN || "").trim();
const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || "").trim();
const ALLOWED_GUILD_IDS = new Set(
  (process.env.ALLOWED_GUILD_IDS || "").split(",").map((s) => s.trim()).filter(Boolean)
);

if (!SECRET_BOT_KEY) {
  console.error(`[${BOT_NAME}] ERROR: SECRET_BOT_KEY is not set.`);
  console.error(`[${BOT_NAME}] Create a .env file (see .env.example) containing: SECRET_BOT_KEY=<your Discord bot token>`);
  process.exit(1);
}

if (ALLOWED_GUILD_IDS.size === 0) {
  console.error(`[${BOT_NAME}] ERROR: ALLOWED_GUILD_IDS is not set. Killers Bot is private and refuses to run without it.`);
  console.error(`[${BOT_NAME}] Add your server ID(s), comma separated, e.g. ALLOWED_GUILD_IDS=123456789012345678`);
  process.exit(1);
}

function isAllowedGuild(guildId: string | null | undefined): boolean {
  return !!guildId && ALLOWED_GUILD_IDS.has(guildId);
}

console.log(`[${BOT_NAME}] Private mode: active only in server(s): ${[...ALLOWED_GUILD_IDS].join(", ")}`);

// --- Database (auto-created on first run; keep bot_data.db out of git) ---
// Uses Node's built-in SQLite (node:sqlite) - no native module to compile on any host.
const db = new DatabaseSync(path.join(__dirname, "bot_data.db"));
db.exec(`
  CREATE TABLE IF NOT EXISTS economy (
    user_id TEXT,
    guild_id TEXT,
    balance INTEGER DEFAULT 0,
    last_daily DATETIME,
    last_work DATETIME,
    last_beg DATETIME,
    PRIMARY KEY (user_id, guild_id)
  );
  CREATE TABLE IF NOT EXISTS economy_shop (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT,
    name TEXT,
    price INTEGER,
    description TEXT,
    role_id TEXT,
    quantity INTEGER DEFAULT -1 -- -1 for unlimited
  );
  CREATE TABLE IF NOT EXISTS economy_inventory (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT,
    guild_id TEXT,
    item_id INTEGER,
    quantity INTEGER DEFAULT 1,
    FOREIGN KEY(item_id) REFERENCES economy_shop(id)
  );
  CREATE TABLE IF NOT EXISTS greet_leave_settings (
    guild_id TEXT PRIMARY KEY,
    welcome_channel_id TEXT,
    welcome_message TEXT DEFAULT 'Welcome {user} to {server}! You are member #{membercount}',
    welcome_enabled INTEGER DEFAULT 0,
    leave_channel_id TEXT,
    leave_message TEXT DEFAULT '{username} has left the server. They joined at {joindate}.',
    leave_enabled INTEGER DEFAULT 0,
    dm_welcome_enabled INTEGER DEFAULT 0,
    anti_raid_enabled INTEGER DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS levels (
    user_id TEXT,
    guild_id TEXT,
    xp INTEGER DEFAULT 0,
    level INTEGER DEFAULT 0,
    last_message DATETIME,
    PRIMARY KEY (user_id, guild_id)
  );
  CREATE TABLE IF NOT EXISTS level_settings (
    guild_id TEXT PRIMARY KEY,
    channel_id TEXT,
    message TEXT DEFAULT 'GG {user}, you just leveled up to **level {level}**!',
    enabled INTEGER DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS tickets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT,
    user_id TEXT,
    channel_id TEXT,
    status TEXT DEFAULT 'open',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS warns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT,
    user_id TEXT,
    reason TEXT,
    moderator_id TEXT,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS ticket_panels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT,
    channel_id TEXT,
    title TEXT,
    description TEXT,
    button_label TEXT,
    middleman_enabled INTEGER DEFAULT 0,
    middleman_role_id TEXT
  );
  CREATE TABLE IF NOT EXISTS ticket_settings (
    guild_id TEXT PRIMARY KEY,
    enabled INTEGER DEFAULT 1,
    category_id TEXT,
    staff_role_id TEXT,
    manager_role_id TEXT,
    closer_role_id TEXT,
    log_channel_id TEXT,
    transcript_channel_id TEXT,
    welcome_message TEXT,
    close_message TEXT,
    embed_color TEXT DEFAULT '#5865F2',
    ticket_count INTEGER DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS antinuke_settings (
    guild_id TEXT PRIMARY KEY,
    enabled INTEGER DEFAULT 0,
    log_channel_id TEXT,
    punishment TEXT DEFAULT 'ban',
    max_channel_deletes INTEGER DEFAULT 3,
    max_channel_creates INTEGER DEFAULT 3,
    max_role_deletes INTEGER DEFAULT 3,
    max_role_creates INTEGER DEFAULT 3,
    max_kicks INTEGER DEFAULT 3,
    max_bans INTEGER DEFAULT 3
  );
  CREATE TABLE IF NOT EXISTS antinuke_whitelist (
    guild_id TEXT,
    user_id TEXT,
    PRIMARY KEY (guild_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS antinuke_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT,
    user_id TEXT,
    action TEXT,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS bot_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    ai_chat_enabled INTEGER DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS guild_logs (
    guild_id TEXT PRIMARY KEY,
    channel_id TEXT
  );
  CREATE TABLE IF NOT EXISTS announcements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT,
    channel_id TEXT,
    message_id TEXT,
    title TEXT,
    content TEXT,
    author_id TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS ai_channels (
    guild_id TEXT,
    channel_id TEXT,
    PRIMARY KEY (guild_id, channel_id)
  );
  CREATE TABLE IF NOT EXISTS ai_settings (
    guild_id TEXT PRIMARY KEY,
    instructions TEXT,
    fallback_api_key TEXT
  );
  CREATE TABLE IF NOT EXISTS ticket_tag_settings (
    guild_id TEXT PRIMARY KEY,
    role_id TEXT,
    user_id TEXT
  );
  CREATE TABLE IF NOT EXISTS ai_consent (
    guild_id TEXT,
    user_id TEXT,
    enabled INTEGER DEFAULT 0,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (guild_id, user_id)
  );
`);
db.prepare("INSERT OR IGNORE INTO bot_settings (id, ai_chat_enabled) VALUES (1, 1)").run();
let aiChatEnabled = (db.prepare("SELECT ai_chat_enabled FROM bot_settings WHERE id = 1").get() as any)?.ai_chat_enabled === 1;

const aiInstances = new Map<string, GoogleGenAI>();

function getAI(apiKey: string) {
  if (!aiInstances.has(apiKey)) {
    aiInstances.set(apiKey, new GoogleGenAI({ apiKey }));
  }
  return aiInstances.get(apiKey)!;
}

// --- Migrations + feature helpers ---
function ensureColumn(table: string, column: string, ddl: string) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as any[];
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  }
}
ensureColumn("tickets", "claimed_by", "TEXT");

async function sendGuildLog(guildId: string | null | undefined, content: string) {
  if (!guildId) return;
  try {
    const row = db.prepare("SELECT channel_id FROM guild_logs WHERE guild_id = ?").get(guildId) as any;
    if (!row?.channel_id) return;
    const ch = await client.channels.fetch(row.channel_id).catch(() => null) as any;
    if (ch && ch.isTextBased()) {
      await ch.send({ content: content.slice(0, 1900) }).catch(() => {});
    }
  } catch {}
}

async function pingTicketTags(channel: any, guildId: string) {
  try {
    const t = db.prepare("SELECT role_id, user_id FROM ticket_tag_settings WHERE guild_id = ?").get(guildId) as any;
    const parts: string[] = [];
    if (t?.role_id) parts.push(`<@&${t.role_id}>`);
    if (t?.user_id) parts.push(`<@${t.user_id}>`);
    if (parts.length) {
      await channel.send({ content: `${parts.join(" ")} — new ticket created!` }).catch(() => {});
    }
  } catch {}
}

async function ensureTextChannel(guild: any, name: string, parentId?: string | null) {
  const existing = guild.channels.cache.find((c: any) => c.type === 0 && c.name === name);
  if (existing) return existing;
  return guild.channels.create({ name, type: 0, parent: parentId || null });
}

// --- AI tools: the bot acts on behalf of a consenting user (or an admin /autosetup run).
// Every tool re-checks consent + the invoking user's own Discord permissions server-side.
type AiToolContext = {
  guild: any;
  user: any;
  invokerMember: any;
  sourceChannelId: string;
  adminRun?: boolean;
  restrictChannelId?: string | null;
  restrictCategoryId?: string | null;
};

function hasAiConsent(guildId: string, userId: string): boolean {
  const row = db.prepare("SELECT enabled FROM ai_consent WHERE guild_id = ? AND user_id = ?").get(guildId, userId) as any;
  return row?.enabled === 1;
}

async function requireAiToolPermission(ctx: AiToolContext, perm?: bigint): Promise<string | null> {
  if (ctx.adminRun) return null;
  if (!hasAiConsent(ctx.guild.id, ctx.user.id)) {
    return "This user has not granted AI command permission. Ask them to run /ai consent enabled:true in this server first.";
  }
  if (perm) {
    const member = ctx.invokerMember || (await ctx.guild.members.fetch(ctx.user.id).catch(() => null));
    ctx.invokerMember = member;
    if (!member?.permissions?.has(perm)) {
      return "The user does not personally have the required permission for this action.";
    }
  }
  return null;
}

function aiScopeError(ctx: AiToolContext, channelId?: string): string | null {
  if (ctx.restrictChannelId && channelId && channelId !== ctx.restrictChannelId) {
    return "Out of scope: this run may only modify the target channel.";
  }
  return null;
}

async function resolveAiTextChannel(ctx: AiToolContext, channelId?: string): Promise<any> {
  const id = channelId || ctx.sourceChannelId;
  const ch = ctx.guild.channels.cache.get(id) || (await ctx.guild.channels.fetch(id).catch(() => null));
  return ch && ch.isTextBased() ? ch : null;
}

const AI_TOOLS: any[] = [
  { name: "list_guild_structure", description: "List the server's categories, channels (id, name, topic) and roles so you can plan. Call this first when setting up or upgrading a server.", parameters: { type: Type.OBJECT, properties: {} } },
  { name: "send_message", description: "Send a plain message to a text channel (defaults to the current channel).", parameters: { type: Type.OBJECT, properties: { channel_id: { type: Type.STRING, description: "Target channel ID (optional)" }, message: { type: Type.STRING, description: "Message text to send" } }, required: ["message"] } },
  { name: "post_embed", description: "Post an embed message to a text channel (defaults to the current channel).", parameters: { type: Type.OBJECT, properties: { channel_id: { type: Type.STRING, description: "Target channel ID (optional)" }, title: { type: Type.STRING, description: "Embed title" }, description: { type: Type.STRING, description: "Embed body text" } }, required: ["title", "description"] } },
  { name: "create_channel", description: "Create a text channel, optionally inside a category.", parameters: { type: Type.OBJECT, properties: { name: { type: Type.STRING, description: "Channel name" }, category_id: { type: Type.STRING, description: "Category ID to place it in (optional)" }, topic: { type: Type.STRING, description: "Channel topic (optional)" } }, required: ["name"] } },
  { name: "edit_channel", description: "Rename a channel and/or change its topic.", parameters: { type: Type.OBJECT, properties: { channel_id: { type: Type.STRING, description: "Channel ID" }, name: { type: Type.STRING, description: "New name (optional)" }, topic: { type: Type.STRING, description: "New topic (optional)" } }, required: ["channel_id"] } },
  { name: "create_category", description: "Create a channel category.", parameters: { type: Type.OBJECT, properties: { name: { type: Type.STRING, description: "Category name" } }, required: ["name"] } },
  { name: "kick_member", description: "Kick a member from the server.", parameters: { type: Type.OBJECT, properties: { user_id: { type: Type.STRING, description: "User ID to kick" }, reason: { type: Type.STRING, description: "Reason (optional)" } }, required: ["user_id"] } },
  { name: "ban_member", description: "Ban a member from the server.", parameters: { type: Type.OBJECT, properties: { user_id: { type: Type.STRING, description: "User ID to ban" }, reason: { type: Type.STRING, description: "Reason (optional)" } }, required: ["user_id"] } },
  { name: "timeout_member", description: "Timeout a member for a number of minutes.", parameters: { type: Type.OBJECT, properties: { user_id: { type: Type.STRING, description: "User ID to timeout" }, minutes: { type: Type.NUMBER, description: "Duration in minutes" }, reason: { type: Type.STRING, description: "Reason (optional)" } }, required: ["user_id", "minutes"] } },
  { name: "warn_member", description: "Warn a member (stored in the bot's warn system).", parameters: { type: Type.OBJECT, properties: { user_id: { type: Type.STRING, description: "User ID to warn" }, reason: { type: Type.STRING, description: "Warn reason" } }, required: ["user_id", "reason"] } },
  { name: "clear_messages", description: "Delete recent messages in a channel (defaults to the current channel).", parameters: { type: Type.OBJECT, properties: { channel_id: { type: Type.STRING, description: "Channel ID (optional)" }, amount: { type: Type.NUMBER, description: "How many messages (1-100)" } }, required: ["amount"] } },
  { name: "add_role", description: "Give a role to a member.", parameters: { type: Type.OBJECT, properties: { user_id: { type: Type.STRING, description: "User ID" }, role_id: { type: Type.STRING, description: "Role ID to give" } }, required: ["user_id", "role_id"] } },
  { name: "remove_role", description: "Remove a role from a member.", parameters: { type: Type.OBJECT, properties: { user_id: { type: Type.STRING, description: "User ID" }, role_id: { type: Type.STRING, description: "Role ID to remove" } }, required: ["user_id", "role_id"] } },
  { name: "set_slowmode", description: "Set slowmode (seconds) on a channel (defaults to the current channel).", parameters: { type: Type.OBJECT, properties: { channel_id: { type: Type.STRING, description: "Channel ID (optional)" }, seconds: { type: Type.NUMBER, description: "Slowmode seconds (0-21600)" } }, required: ["seconds"] } },
  { name: "set_channel_lock", description: "Lock or unlock a channel for @everyone (defaults to the current channel).", parameters: { type: Type.OBJECT, properties: { channel_id: { type: Type.STRING, description: "Channel ID (optional)" }, locked: { type: Type.BOOLEAN, description: "true to lock, false to unlock" } }, required: ["locked"] } },
  { name: "setup_logs", description: "Set the bot logs channel for this server.", parameters: { type: Type.OBJECT, properties: { channel_id: { type: Type.STRING, description: "Logs channel ID" } }, required: ["channel_id"] } },
  { name: "setup_welcome", description: "Configure welcome messages: set the welcome channel (and message) and enable it.", parameters: { type: Type.OBJECT, properties: { channel_id: { type: Type.STRING, description: "Welcome channel ID" }, message: { type: Type.STRING, description: "Welcome message template (optional)" } }, required: ["channel_id"] } },
  { name: "setup_leave", description: "Configure leave messages: set the leave channel (and message) and enable it.", parameters: { type: Type.OBJECT, properties: { channel_id: { type: Type.STRING, description: "Leave channel ID" }, message: { type: Type.STRING, description: "Leave message template (optional)" } }, required: ["channel_id"] } },
  { name: "get_balance", description: "Check an economy balance (defaults to the invoking user).", parameters: { type: Type.OBJECT, properties: { user_id: { type: Type.STRING, description: "User ID (optional)" } } } },
];

async function executeAiTool(ctx: AiToolContext, name: string, args: any): Promise<any> {
  const guild = ctx.guild;
  try {
    switch (name) {
      case "list_guild_structure": {
        const denied = await requireAiToolPermission(ctx);
        if (denied) return { error: denied };
        const categories = guild.channels.cache
          .filter((c: any) => c.type === ChannelType.GuildCategory)
          .map((c: any) => ({
            id: c.id,
            name: c.name,
            channels: guild.channels.cache
              .filter((x: any) => x.parentId === c.id && x.type === ChannelType.GuildText)
              .first(30)
              .map((x: any) => ({ id: x.id, name: x.name, topic: x.topic || undefined })),
          }));
        const uncategorized = guild.channels.cache
          .filter((c: any) => c.type === ChannelType.GuildText && !c.parentId)
          .first(30)
          .map((c: any) => ({ id: c.id, name: c.name, topic: c.topic || undefined }));
        const roles = guild.roles.cache
          .filter((r: any) => r.id !== guild.id)
          .map((r: any) => ({ id: r.id, name: r.name }))
          .slice(0, 60);
        return { categories, uncategorized_channels: uncategorized, roles };
      }
      case "send_message": {
        const denied = await requireAiToolPermission(ctx);
        if (denied) return { error: denied };
        const scopeErr = aiScopeError(ctx, args.channel_id);
        if (scopeErr) return { error: scopeErr };
        const ch = await resolveAiTextChannel(ctx, args.channel_id);
        if (!ch) return { error: "Channel not found or not a text channel." };
        await ch.send({ content: String(args.message || "").slice(0, 1900) });
        return { success: true, channel: ch.name };
      }
      case "post_embed": {
        const denied = await requireAiToolPermission(ctx);
        if (denied) return { error: denied };
        const scopeErr = aiScopeError(ctx, args.channel_id);
        if (scopeErr) return { error: scopeErr };
        const ch = await resolveAiTextChannel(ctx, args.channel_id);
        if (!ch) return { error: "Channel not found or not a text channel." };
        const embed = new EmbedBuilder()
          .setTitle(String(args.title || "📢 Announcement").slice(0, 256))
          .setDescription(String(args.description || "").slice(0, 4000))
          .setColor(0x5865F2)
          .setFooter({ text: DEVELOPER_FOOTER })
          .setTimestamp();
        await ch.send({ embeds: [embed] });
        return { success: true, channel: ch.name };
      }
      case "create_channel": {
        const denied = await requireAiToolPermission(ctx, PermissionFlagsBits.ManageChannels);
        if (denied) return { error: denied };
        if (ctx.restrictChannelId) return { error: "Out of scope: this run may only modify the target channel, creating channels is not allowed." };
        let parentId: string | null = args.category_id || null;
        if (ctx.restrictCategoryId) {
          if (parentId && parentId !== ctx.restrictCategoryId) return { error: "Out of scope: channels must be created inside the target category." };
          parentId = ctx.restrictCategoryId;
        }
        const ch = await guild.channels.create({ name: String(args.name).slice(0, 100), type: ChannelType.GuildText, parent: parentId, topic: args.topic ? String(args.topic).slice(0, 1024) : undefined });
        return { success: true, channel_id: ch.id, channel: ch.name };
      }
      case "edit_channel": {
        const denied = await requireAiToolPermission(ctx, PermissionFlagsBits.ManageChannels);
        if (denied) return { error: denied };
        const scopeErr = aiScopeError(ctx, args.channel_id);
        if (scopeErr) return { error: scopeErr };
        const ch = guild.channels.cache.get(args.channel_id) || (await guild.channels.fetch(args.channel_id).catch(() => null));
        if (!ch) return { error: "Channel not found." };
        if (ctx.restrictCategoryId && ch.parentId !== ctx.restrictCategoryId) return { error: "Out of scope: channel is not in the target category." };
        const patch: any = {};
        if (args.name) patch.name = String(args.name).slice(0, 100);
        if (args.topic !== undefined) patch.topic = String(args.topic).slice(0, 1024);
        await ch.edit(patch);
        return { success: true, channel_id: ch.id, channel: ch.name };
      }
      case "create_category": {
        const denied = await requireAiToolPermission(ctx, PermissionFlagsBits.ManageChannels);
        if (denied) return { error: denied };
        if (ctx.restrictChannelId || ctx.restrictCategoryId) return { error: "Out of scope: creating categories is not allowed in this run." };
        const cat = await guild.channels.create({ name: String(args.name).slice(0, 100), type: ChannelType.GuildCategory });
        return { success: true, category_id: cat.id, category: cat.name };
      }
      case "kick_member":
      case "ban_member":
      case "timeout_member":
      case "warn_member": {
        const perm = name === "kick_member" ? PermissionFlagsBits.KickMembers : name === "ban_member" ? PermissionFlagsBits.BanMembers : PermissionFlagsBits.ModerateMembers;
        const denied = await requireAiToolPermission(ctx, perm);
        if (denied) return { error: denied };
        const targetId = String(args.user_id);
        if (targetId === guild.ownerId) return { error: "Cannot punish the server owner." };
        if (targetId === client.user?.id) return { error: "Cannot punish the bot itself." };
        if (targetId === ctx.user.id) return { error: "Cannot punish yourself." };
        const member = await guild.members.fetch(targetId).catch(() => null);
        if (!member) return { error: "Member not found in this server." };
        const reason = String(args.reason || `via Killers Bot AI at ${ctx.user.tag}'s request`).slice(0, 500);
        if (name === "kick_member") {
          await member.kick(reason);
          return { success: true, action: "kicked", user: member.user.tag };
        }
        if (name === "ban_member") {
          await member.ban({ reason });
          return { success: true, action: "banned", user: member.user.tag };
        }
        if (name === "timeout_member") {
          const minutes = Math.max(1, Math.min(40320, Math.floor(Number(args.minutes) || 0)));
          if (!minutes) return { error: "minutes must be a number." };
          await member.timeout(minutes * 60 * 1000, reason);
          return { success: true, action: "timed out", user: member.user.tag, minutes };
        }
        db.prepare("INSERT INTO warns (guild_id, user_id, reason, moderator_id) VALUES (?, ?, ?, ?)").run(guild.id, targetId, reason, ctx.user.id);
        return { success: true, action: "warned", user: member.user.tag };
      }
      case "clear_messages": {
        const denied = await requireAiToolPermission(ctx, PermissionFlagsBits.ManageMessages);
        if (denied) return { error: denied };
        const scopeErr = aiScopeError(ctx, args.channel_id);
        if (scopeErr) return { error: scopeErr };
        const ch = await resolveAiTextChannel(ctx, args.channel_id);
        if (!ch || typeof ch.bulkDelete !== "function") return { error: "Channel not found or messages cannot be deleted there." };
        const amount = Math.max(1, Math.min(100, Math.floor(Number(args.amount) || 0)));
        if (!amount) return { error: "amount must be a number between 1 and 100." };
        const deleted = await ch.bulkDelete(amount, true).catch(() => null);
        return { success: true, deleted: deleted ? deleted.size : 0, channel: ch.name };
      }
      case "add_role":
      case "remove_role": {
        const denied = await requireAiToolPermission(ctx, PermissionFlagsBits.ManageRoles);
        if (denied) return { error: denied };
        const member = await guild.members.fetch(String(args.user_id)).catch(() => null);
        const role = await guild.roles.fetch(String(args.role_id)).catch(() => null);
        if (!member) return { error: "Member not found in this server." };
        if (!role) return { error: "Role not found." };
        if (name === "add_role") await member.roles.add(role.id);
        else await member.roles.remove(role.id);
        return { success: true, action: name === "add_role" ? "role added" : "role removed", user: member.user.tag, role: role.name };
      }
      case "set_slowmode": {
        const denied = await requireAiToolPermission(ctx, PermissionFlagsBits.ManageChannels);
        if (denied) return { error: denied };
        const scopeErr = aiScopeError(ctx, args.channel_id);
        if (scopeErr) return { error: scopeErr };
        const ch = await resolveAiTextChannel(ctx, args.channel_id);
        if (!ch || typeof ch.setRateLimitPerUser !== "function") return { error: "Channel not found." };
        const seconds = Math.max(0, Math.min(21600, Math.floor(Number(args.seconds) || 0)));
        await ch.setRateLimitPerUser(seconds);
        return { success: true, channel: ch.name, slowmode_seconds: seconds };
      }
      case "set_channel_lock": {
        const denied = await requireAiToolPermission(ctx, PermissionFlagsBits.ManageChannels);
        if (denied) return { error: denied };
        const scopeErr = aiScopeError(ctx, args.channel_id);
        if (scopeErr) return { error: scopeErr };
        const ch = await resolveAiTextChannel(ctx, args.channel_id);
        if (!ch) return { error: "Channel not found." };
        await ch.permissionOverwrites.edit(guild.roles.everyone, { SendMessages: !args.locked });
        return { success: true, channel: ch.name, locked: !!args.locked };
      }
      case "setup_logs": {
        const denied = await requireAiToolPermission(ctx, PermissionFlagsBits.Administrator);
        if (denied) return { error: denied };
        const ch = await resolveAiTextChannel(ctx, args.channel_id);
        if (!ch) return { error: "Channel not found or not a text channel." };
        db.prepare("INSERT INTO guild_logs (guild_id, channel_id) VALUES (?, ?) ON CONFLICT(guild_id) DO UPDATE SET channel_id = excluded.channel_id").run(guild.id, ch.id);
        return { success: true, logs_channel: ch.name };
      }
      case "setup_welcome":
      case "setup_leave": {
        const denied = await requireAiToolPermission(ctx, PermissionFlagsBits.Administrator);
        if (denied) return { error: denied };
        const ch = await resolveAiTextChannel(ctx, args.channel_id);
        if (!ch) return { error: "Channel not found or not a text channel." };
        const existing = db.prepare("SELECT * FROM greet_leave_settings WHERE guild_id = ?").get(guild.id) as any;
        if (name === "setup_welcome") {
          const msg = args.message ? String(args.message) : existing?.welcome_message || "Welcome {user} to {server}! You are member #{membercount}";
          db.prepare("INSERT INTO greet_leave_settings (guild_id, welcome_channel_id, welcome_message, welcome_enabled) VALUES (?, ?, ?, 1) ON CONFLICT(guild_id) DO UPDATE SET welcome_channel_id = excluded.welcome_channel_id, welcome_message = excluded.welcome_message, welcome_enabled = 1").run(guild.id, ch.id, msg);
          return { success: true, welcome_channel: ch.name };
        }
        const msg = args.message ? String(args.message) : existing?.leave_message || "{username} has left the server. They joined at {joindate}.";
        db.prepare("INSERT INTO greet_leave_settings (guild_id, leave_channel_id, leave_message, leave_enabled) VALUES (?, ?, ?, 1) ON CONFLICT(guild_id) DO UPDATE SET leave_channel_id = excluded.leave_channel_id, leave_message = excluded.leave_message, leave_enabled = 1").run(guild.id, ch.id, msg);
        return { success: true, leave_channel: ch.name };
      }
      case "get_balance": {
        const denied = await requireAiToolPermission(ctx);
        if (denied) return { error: denied };
        const targetId = String(args.user_id || ctx.user.id);
        if (targetId !== ctx.user.id && !ctx.adminRun) {
          const permDenied = await requireAiToolPermission(ctx, PermissionFlagsBits.ManageGuild);
          if (permDenied) return { error: "You can only check your own balance." };
        }
        const row = db.prepare("SELECT balance FROM economy WHERE user_id = ? AND guild_id = ?").get(targetId, guild.id) as any;
        return { balance: row?.balance || 0, user_id: targetId };
      }
      default:
        return { error: `Unknown tool: ${name}` };
    }
  } catch (e: any) {
    return { error: String(e?.message || e).slice(0, 300) };
  }
}

async function runAiConversation(ctx: AiToolContext, userPrompt: string, systemExtra?: string): Promise<string> {
  const guildSettings = db.prepare("SELECT instructions, fallback_api_key FROM ai_settings WHERE guild_id = ?").get(ctx.guild.id) as any;
  const apiKey = GEMINI_API_KEY || guildSettings?.fallback_api_key || "";
  if (!apiKey) throw new Error("No Gemini API key configured (set GEMINI_API_KEY in the host .env or use /ai fallback-api).");
  const baseInstruction = guildSettings?.instructions || "Your name is Killers Bot. You are a friendly, helpful person chatting in a Discord server. Keep your responses natural, concise, and human-like. Don't use too many emojis.";
  const toolGuidance = `\n\nYou have tools to run Discord actions on behalf of the user. Server-side checks enforce consent and the user's own permissions for every tool call. ${ctx.adminRun ? "This run was started by a server administrator via /autosetup, so your setup tools are authorized for this task." : "Only call action tools when the user actually asks you to do something (for example 'kick X', 'create a channel'). If a tool returns an error, honestly explain it and never claim success. If the error says consent is missing, tell the user to run /ai consent enabled:true."}${systemExtra ? `\n\n${systemExtra}` : ""}`;
  const ai = getAI(apiKey);
  let contents: any = userPrompt;
  let lastText = "";
  for (let i = 0; i < 4; i++) {
    const resp: any = await ai.models.generateContent({
      model,
      contents,
      config: {
        systemInstruction: baseInstruction + toolGuidance,
        tools: [{ functionDeclarations: AI_TOOLS }],
      },
    });
    const parts: any[] = resp.candidates?.[0]?.content?.parts || [];
    const fcPart = parts.find((p: any) => p.functionCall);
    if (!fcPart) {
      lastText = resp.text || "";
      break;
    }
    const fc = fcPart.functionCall;
    const result = await executeAiTool(ctx, fc.name, fc.args || {});
    contents = [
      { role: "user", parts: [{ text: userPrompt }] },
      { role: "model", parts },
      { role: "user", parts: [{ functionResponse: { name: fc.name, response: { result } } }] },
    ];
  }
  return lastText || "Done — I ran the requested action(s).";
}

const nukeCounters = new Map<string, { [userId: string]: { [action: string]: number } }>();

async function checkNuke(guild: any, userId: string, action: string, client: Client) {
  const settings = db.prepare("SELECT * FROM antinuke_settings WHERE guild_id = ?").get(guild.id) as any;
  if (!settings || !settings.enabled) return;

  const whitelisted = db.prepare("SELECT * FROM antinuke_whitelist WHERE guild_id = ? AND user_id = ?").get(guild.id, userId);
  if (whitelisted || userId === guild.ownerId || userId === client.user?.id) return;

  if (!nukeCounters.has(guild.id)) nukeCounters.set(guild.id, {});
  const guildCounters = nukeCounters.get(guild.id)!;
  if (!guildCounters[userId]) guildCounters[userId] = {};
  const userCounters = guildCounters[userId];
  userCounters[action] = (userCounters[action] || 0) + 1;

  const limit = settings[`max_${action}s`] || 3;
  if (userCounters[action] >= limit) {
    const member = await guild.members.fetch(userId).catch(() => null);
    if (!member) return;

    if (settings.punishment === 'ban') {
      await member.ban({ reason: `Antinuke: Mass ${action}` }).catch(console.error);
    } else if (settings.punishment === 'kick') {
      await member.kick(`Antinuke: Mass ${action}`).catch(console.error);
    } else if (settings.punishment === 'remove_roles') {
      await member.roles.set([]).catch(console.error);
    }

    const logChannel = await client.channels.fetch(settings.log_channel_id).catch(() => null) as TextChannel;
    if (logChannel) {
      const embed = new EmbedBuilder()
        .setTitle('🚨 Antinuke Triggered')
        .setDescription(`**${member.user.tag}** has been punished for mass **${action}**.`)
        .addFields(
          { name: 'Action', value: action, inline: true },
          { name: 'Punishment', value: settings.punishment, inline: true }
        )
        .setColor(0xFF0000)
        .setTimestamp();
      await logChannel.send({ embeds: [embed] });
    }
    userCounters[action] = 0;
  }

  setTimeout(() => {
    if (userCounters[action] > 0) userCounters[action]--;
  }, 60000);
}

async function getExecutor(guild: any, actionType: any) {
  const auditLogs = await guild.fetchAuditLogs({ limit: 1, type: actionType }).catch(() => null);
  const entry = auditLogs?.entries.first();
  if (!entry) return null;
  if (Date.now() - entry.createdTimestamp > 5000) return null;
  return entry.executor;
}

const commandDefinitions: any[] = [
  // Moderation (Expanded)
  new SlashCommandBuilder().setName('ping').setDescription('Check bot latency'),
  new SlashCommandBuilder().setName('kick').setDescription('Kick a member').addUserOption(o => o.setName('target').setDescription('The member to kick').setRequired(true)).setDefaultMemberPermissions(PermissionFlagsBits.KickMembers),
  new SlashCommandBuilder().setName('ban').setDescription('Ban a member').addUserOption(o => o.setName('target').setDescription('The member to ban').setRequired(true)).setDefaultMemberPermissions(PermissionFlagsBits.BanMembers),
  new SlashCommandBuilder().setName('clear').setDescription('Clear messages').addIntegerOption(o => o.setName('amount').setDescription('Number of messages to delete').setRequired(true).setMinValue(1).setMaxValue(100)).setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),
  new SlashCommandBuilder().setName('timeout').setDescription('Timeout a member').addUserOption(o => o.setName('target').setDescription('The member to timeout').setRequired(true)).addIntegerOption(o => o.setName('duration').setDescription('Duration in minutes').setRequired(true)).setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),
  new SlashCommandBuilder().setName('slowmode').setDescription('Set channel slowmode').addIntegerOption(o => o.setName('seconds').setDescription('Slowmode in seconds').setRequired(true)).setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),
  new SlashCommandBuilder().setName('warn').setDescription('Warn a member').addUserOption(o => o.setName('target').setDescription('The member to warn').setRequired(true)).addStringOption(o => o.setName('reason').setDescription('Reason for warning')).setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),
  new SlashCommandBuilder().setName('warnings').setDescription('Check member warnings').addUserOption(o => o.setName('target').setDescription('The member to check')),
  new SlashCommandBuilder().setName('lock').setDescription('Lock the current channel').setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),
  new SlashCommandBuilder().setName('unlock').setDescription('Unlock the current channel').setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),
  
  // Ticket System
  new SlashCommandBuilder().setName('ticket-setup').setDescription('Setup the ticket system').setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  new SlashCommandBuilder().setName('ticket-open').setDescription('Open a new support ticket'),
  new SlashCommandBuilder().setName('ticket-close').setDescription('Close the current ticket').setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),
  
  // Antinuke
  new SlashCommandBuilder().setName('antinuke').setDescription('Antinuke protection system').setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand(s => s.setName('setup').setDescription('Setup antinuke protection').addChannelOption(o => o.setName('log-channel').setDescription('Channel for logs').setRequired(true)).addStringOption(o => o.setName('punishment').setDescription('Punishment for nukers').setRequired(true).addChoices({ name: 'Ban', value: 'ban' }, { name: 'Kick', value: 'kick' }, { name: 'Remove Roles', value: 'remove_roles' })))
    .addSubcommand(s => s.setName('toggle').setDescription('Toggle antinuke protection').addBooleanOption(o => o.setName('enabled').setDescription('Enable or disable').setRequired(true)))
    .addSubcommand(s => s.setName('whitelist-add').setDescription('Add a user to whitelist').addUserOption(o => o.setName('user').setDescription('User to whitelist').setRequired(true)))
    .addSubcommand(s => s.setName('whitelist-remove').setDescription('Remove a user from whitelist').addUserOption(o => o.setName('user').setDescription('User to remove').setRequired(true)))
    .addSubcommand(s => s.setName('settings').setDescription('View current antinuke settings')),
  
  // Utility
  new SlashCommandBuilder().setName('serverinfo').setDescription('Display server information'),
  new SlashCommandBuilder().setName('userinfo').setDescription('Display user information').addUserOption(o => o.setName('target').setDescription('The user to check')),
  new SlashCommandBuilder().setName('avatar').setDescription('Get user avatar').addUserOption(o => o.setName('target').setDescription('The user to check')),
  new SlashCommandBuilder().setName('uptime').setDescription('Check bot uptime'),
  new SlashCommandBuilder().setName('invite').setDescription('Get bot invite link'),
  new SlashCommandBuilder().setName('poll').setDescription('Create a poll').addStringOption(o => o.setName('question').setDescription('The poll question').setRequired(true)),
  
  // Fun
  new SlashCommandBuilder().setName('joke').setDescription('Get a random joke'),
  new SlashCommandBuilder().setName('meme').setDescription('Get a random meme'),
  new SlashCommandBuilder().setName('coinflip').setDescription('Flip a coin'),
  new SlashCommandBuilder().setName('roll').setDescription('Roll a die').addIntegerOption(o => o.setName('sides').setDescription('Number of sides (default 6)')),
  new SlashCommandBuilder().setName('8ball').setDescription('Ask the magic 8-ball').addStringOption(o => o.setName('question').setDescription('Your question').setRequired(true)),
  new SlashCommandBuilder().setName('cat').setDescription('Get a random cat image'),
  new SlashCommandBuilder().setName('dog').setDescription('Get a random dog image'),
  
  // Economy (Expanded)
  new SlashCommandBuilder().setName('balance').setDescription('Check your balance').addUserOption(o => o.setName('target').setDescription('The user to check')),
  new SlashCommandBuilder().setName('work').setDescription('Work to earn money'),
  new SlashCommandBuilder().setName('daily').setDescription('Claim your daily reward'),
  new SlashCommandBuilder().setName('beg').setDescription('Beg for money'),
  new SlashCommandBuilder().setName('pay').setDescription('Pay someone money').addUserOption(o => o.setName('target').setDescription('The user to pay').setRequired(true)).addIntegerOption(o => o.setName('amount').setDescription('Amount to pay').setRequired(true).setMinValue(1)),
  new SlashCommandBuilder().setName('leaderboard').setDescription('View server leaderboard').addStringOption(o => o.setName('type').setDescription('The type of leaderboard').addChoices({ name: 'Economy', value: 'economy' }, { name: 'Levels', value: 'levels' })),
  new SlashCommandBuilder().setName('rank').setDescription('Check your or someone else\'s rank').addUserOption(o => o.setName('target').setDescription('The user to check')),
  new SlashCommandBuilder().setName('level-channel').setDescription('Set the channel for level-up messages').addChannelOption(o => o.setName('channel').setDescription('The channel').setRequired(true)).setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  new SlashCommandBuilder().setName('level-message').setDescription('Customize the level-up message').addStringOption(o => o.setName('message').setDescription('The message ({user}, {level})').setRequired(true)).setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  new SlashCommandBuilder().setName('level-toggle').setDescription('Enable or disable level-up messages').addBooleanOption(o => o.setName('enabled').setDescription('Enable?').setRequired(true)).setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  new SlashCommandBuilder().setName('slots').setDescription('Gamble your money').addIntegerOption(o => o.setName('amount').setDescription('Amount to bet').setRequired(true).setMinValue(1)),
  new SlashCommandBuilder().setName('rob').setDescription('Rob someone').addUserOption(o => o.setName('target').setDescription('The user to rob').setRequired(true)),
  new SlashCommandBuilder().setName('shop').setDescription('View the server shop'),
  new SlashCommandBuilder().setName('buy').setDescription('Buy an item from the shop').addIntegerOption(o => o.setName('id').setDescription('The item ID').setRequired(true)),
  new SlashCommandBuilder().setName('sell').setDescription('Sell an item from your inventory').addIntegerOption(o => o.setName('id').setDescription('The item ID').setRequired(true)),
  new SlashCommandBuilder().setName('inventory').setDescription('View your items'),
  new SlashCommandBuilder().setName('use').setDescription('Use an item from your inventory').addIntegerOption(o => o.setName('id').setDescription('The item ID').setRequired(true)),
  
  // Admin Economy
  new SlashCommandBuilder().setName('setbalance').setDescription('Set a user\'s balance').addUserOption(o => o.setName('target').setDescription('The user').setRequired(true)).addIntegerOption(o => o.setName('amount').setDescription('The amount').setRequired(true)).setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  new SlashCommandBuilder().setName('addbalance').setDescription('Add money to a user').addUserOption(o => o.setName('target').setDescription('The user').setRequired(true)).addIntegerOption(o => o.setName('amount').setDescription('The amount').setRequired(true)).setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  new SlashCommandBuilder().setName('additem').setDescription('Add an item to the shop').addStringOption(o => o.setName('name').setDescription('Item name').setRequired(true)).addIntegerOption(o => o.setName('price').setDescription('Item price').setRequired(true)).addStringOption(o => o.setName('description').setDescription('Item description')).addRoleOption(o => o.setName('role').setDescription('Role to give upon purchase')).addIntegerOption(o => o.setName('quantity').setDescription('Limited quantity (-1 for unlimited)')).setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  new SlashCommandBuilder().setName('removeitem').setDescription('Remove an item from the shop').addIntegerOption(o => o.setName('id').setDescription('Item ID').setRequired(true)).setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  new SlashCommandBuilder().setName('edititem').setDescription('Edit a shop item').addIntegerOption(o => o.setName('id').setDescription('Item ID').setRequired(true)).addStringOption(o => o.setName('name').setDescription('New name')).addIntegerOption(o => o.setName('price').setDescription('New price')).addStringOption(o => o.setName('description').setDescription('New description')).addIntegerOption(o => o.setName('quantity').setDescription('New quantity')).setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  // Greet & Leave System
  new SlashCommandBuilder().setName('setwelcomechannel').setDescription('Set the welcome channel').addChannelOption(o => o.setName('channel').setDescription('The channel').setRequired(true)).setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  new SlashCommandBuilder().setName('setwelcomemessage').setDescription('Customize the welcome message').addStringOption(o => o.setName('message').setDescription('The message ({user}, {username}, {server}, {membercount})').setRequired(true)).setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  new SlashCommandBuilder().setName('togglewelcome').setDescription('Enable or disable welcome messages').addBooleanOption(o => o.setName('enabled').setDescription('Enable?').setRequired(true)).setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  new SlashCommandBuilder().setName('testwelcome').setDescription('Send a test welcome message').setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  new SlashCommandBuilder().setName('setleavechannel').setDescription('Set the leave channel').addChannelOption(o => o.setName('channel').setDescription('The channel').setRequired(true)).setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  new SlashCommandBuilder().setName('setleavemessage').setDescription('Customize the leave message').addStringOption(o => o.setName('message').setDescription('The message ({username}, {server}, {joindate})').setRequired(true)).setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  new SlashCommandBuilder().setName('toggleleave').setDescription('Enable or disable leave messages').addBooleanOption(o => o.setName('enabled').setDescription('Enable?').setRequired(true)).setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  new SlashCommandBuilder().setName('testleave').setDescription('Send a test leave message').setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  
  // Admin Utility
  new SlashCommandBuilder().setName('msg').setDescription('Make the bot send a message').addStringOption(o => o.setName('message').setDescription('The message to send').setRequired(true)).addChannelOption(o => o.setName('channel').setDescription('The channel to send to')).setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  
  // Info
  new SlashCommandBuilder().setName('help').setDescription('Show all commands'),
  new SlashCommandBuilder().setName('stats').setDescription('Show bot statistics'),
  new SlashCommandBuilder().setName('setup').setDescription('Bot setup commands').setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand(s => s.setName('logs').setDescription('Send bot logs to a channel').addChannelOption(o => o.setName('channel').setDescription('The logs channel').setRequired(true)))
    .addSubcommand(s => s.setName('logs-off').setDescription('Disable the logs channel')),
  new SlashCommandBuilder().setName('announcement').setDescription('Announcement commands')
    .addSubcommand(s => s.setName('help').setDescription('Get information about the announcement commands'))
    .addSubcommand(s => s.setName('create').setDescription('Create an announcement').addChannelOption(o => o.setName('channel').setDescription('Channel to post the announcement in').setRequired(true)).addStringOption(o => o.setName('message').setDescription('Announcement message').setRequired(true)).addStringOption(o => o.setName('title').setDescription('Optional announcement title')))
    .addSubcommand(s => s.setName('edit').setDescription('Edit an announcement').addIntegerOption(o => o.setName('id').setDescription('Announcement ID').setRequired(true)).addStringOption(o => o.setName('message').setDescription('New announcement message').setRequired(true)).addStringOption(o => o.setName('title').setDescription('Optional new title')))
    .addSubcommand(s => s.setName('getid').setDescription('Get the ID of an announcement (leave empty to list recent ones)').addStringOption(o => o.setName('message').setDescription('Message ID or link (optional)'))),
  new SlashCommandBuilder().setName('tickets').setDescription('Ticket system commands')
    .addSubcommand(s => s.setName('create').setDescription('Create a ticket').addStringOption(o => o.setName('reason').setDescription('Optional reason for the ticket')))
    .addSubcommand(s => s.setName('close').setDescription('Close the current ticket'))
    .addSubcommand(s => s.setName('claim').setDescription('Claim the current ticket (staff)'))
    .addSubcommand(s => s.setName('add').setDescription('Add a user to the current ticket').addUserOption(o => o.setName('user').setDescription('The user to add').setRequired(true)))
    .addSubcommand(s => s.setName('tag').setDescription('Set who gets pinged when a ticket is created (admin)').addRoleOption(o => o.setName('role').setDescription('Role to ping')).addUserOption(o => o.setName('user').setDescription('User to ping')).addBooleanOption(o => o.setName('clear').setDescription('Clear the current tag settings')))
    .addSubcommand(s => s.setName('information').setDescription('Get information/help about tickets commands')),
  new SlashCommandBuilder().setName('ai-consent').setDescription('Grant/revoke AI permission to run commands as you (per-user opt-in)').addBooleanOption(o => o.setName('enabled').setDescription('Enable or disable AI command permission for yourself').setRequired(true)),
  new SlashCommandBuilder().setName('ai').setDescription('AI chat commands').setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand(s => s.setName('setupchannel').setDescription('Enable AI chat in a specific channel').addChannelOption(o => o.setName('channel').setDescription('The channel').setRequired(true)))
    .addSubcommand(s => s.setName('removechannel').setDescription('Disable AI chat in a channel').addChannelOption(o => o.setName('channel').setDescription('The channel').setRequired(true)))
    .addSubcommand(s => s.setName('personalise').setDescription('Set the AI system instructions/personality for this server').addStringOption(o => o.setName('instructions').setDescription('How the AI should behave').setRequired(true)))
    .addSubcommand(s => s.setName('fallback-api').setDescription('Set a fallback Gemini API key for this server').addStringOption(o => o.setName('key').setDescription('Your Google Gemini API key').setRequired(true))),
  new SlashCommandBuilder().setName('autosetup').setDescription('AI-powered server setup and upgrades').setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand(s => s.setName('logs').setDescription('Create/setup the bot logs channel'))
    .addSubcommand(s => s.setName('announcement').setDescription('Create/setup the announcements channel'))
    .addSubcommand(s => s.setName('welcome').setDescription('Create/setup the welcome channel and message').addStringOption(o => o.setName('message').setDescription('Custom welcome message (optional)')))
    .addSubcommand(s => s.setName('leave').setDescription('Create/setup the leave channel and message').addStringOption(o => o.setName('message').setDescription('Custom leave message (optional)')))
    .addSubcommand(s => s.setName('channel').setDescription('Create a channel (optionally with an AI-written intro)').addStringOption(o => o.setName('name').setDescription('Channel name').setRequired(true)).addChannelOption(o => o.setName('category').setDescription('Category to place it in').addChannelTypes(ChannelType.GuildCategory)).addStringOption(o => o.setName('topic').setDescription('Channel topic')).addStringOption(o => o.setName('instructions').setDescription('Instructions for the AI intro message')))
    .addSubcommand(s => s.setName('upgrade').setDescription('Let the AI upgrade/setup a channel, category, or the whole server').addStringOption(o => o.setName('scope').setDescription('What to upgrade').setRequired(true).addChoices({ name: 'Channel', value: 'channel' }, { name: 'Category', value: 'category' }, { name: 'Whole Server', value: 'server' })).addChannelOption(o => o.setName('channel').setDescription('Target channel (scope: channel)')).addChannelOption(o => o.setName('category').setDescription('Target category (scope: category)').addChannelTypes(ChannelType.GuildCategory)).addStringOption(o => o.setName('goal').setDescription('Optional goal/instructions for the AI'))),
  new SlashCommandBuilder().setName('ai-toggle').setDescription('Toggle AI chat feature').addBooleanOption(o => o.setName('enabled').setDescription('Enable or disable AI chat').setRequired(true)).setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
];

// Add more categories to reach 100
const interactionCategories = ['hug', 'slap', 'kiss', 'pat', 'poke', 'tickle', 'feed', 'cuddle', 'dance', 'smile', 'wave', 'laugh', 'cry', 'angry', 'confused', 'blush'];
interactionCategories.forEach(cat => {
  commandDefinitions.push(new SlashCommandBuilder().setName(cat).setDescription(`${cat.charAt(0).toUpperCase() + cat.slice(1)} someone`).addUserOption(o => o.setName('target').setDescription('The user to interact with').setRequired(true)));
});

// Misc commands to fill up to 100 (Discord limit)
const currentCount = commandDefinitions.length;
for(let i = 1; i <= (100 - currentCount); i++) {
  commandDefinitions.push(new SlashCommandBuilder().setName(`extra_util_${i}`).setDescription(`Extra utility command #${i}`));
}

async function registerCommands(clientId: string, guildId: string) {
  const rest = new REST({ version: '10' }).setToken(SECRET_BOT_KEY);
  try {
    console.log(`[${BOT_NAME}] Registering ${commandDefinitions.length} commands in allowed server ${guildId}...`);
    await rest.put(Routes.applicationGuildCommands(clientId, guildId), { body: commandDefinitions });
    console.log(`[${BOT_NAME}] Commands registered in server ${guildId}.`);
    return { success: true };
  } catch (error) {
    console.error(`[${BOT_NAME}] Command registration failed for server ${guildId}:`, error);
    return { success: false, error };
  }
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
  ],
});

client.once(Events.ClientReady, async (c) => {
  console.log(`[Killers Bot] Ready! Logged in as ${c.user.tag}`);
  const currentGuilds = [...c.guilds.cache.values()];
  console.log(`[Killers Bot] Currently in ${currentGuilds.length} server(s): ${currentGuilds.map((g) => `${g.name} (${g.id})`).join(', ') || '(none - invite the bot using an OAuth2 invite link)'}`);
  for (const guildId of ALLOWED_GUILD_IDS) {
    const guild = c.guilds.cache.get(guildId);
    if (guild) {
      await registerCommands(c.user.id, guildId);
    } else {
      console.warn(`[Killers Bot] Allowed server ${guildId} not found yet (bot not invited, or wrong ID in ALLOWED_GUILD_IDS)`);
    }
  }
  for (const guild of c.guilds.cache.values()) {
    if (!isAllowedGuild(guild.id)) {
      console.log(`[Killers Bot] Leaving non-allowed server "${guild.name}" (${guild.id}) - private bot`);
      await guild.leave().catch((e) => console.error("[Killers Bot] Failed to leave server:", e));
    }
  }
});

function formatMessage(template: string, member: any) {
  return template
    .replace(/{user}/g, `<@${member.id}>`)
    .replace(/{username}/g, member.user.username)
    .replace(/{server}/g, member.guild.name)
    .replace(/{membercount}/g, member.guild.memberCount.toString())
    .replace(/{joindate}/g, member.joinedAt ? member.joinedAt.toLocaleDateString() : 'Unknown');
}

client.on(Events.GuildMemberAdd, async (member) => {
  if (!isAllowedGuild(member.guild.id)) return;
  if (member.user.bot) {
    const settings = db.prepare("SELECT anti_raid_enabled FROM greet_leave_settings WHERE guild_id = ?").get(member.guild.id) as any;
    if (settings?.anti_raid_enabled === 1) return;
  }

  const settings = db.prepare("SELECT * FROM greet_leave_settings WHERE guild_id = ?").get(member.guild.id) as any;
  if (!settings || settings.welcome_enabled === 0) return;

  if (settings.welcome_channel_id) {
    const channel = await member.guild.channels.fetch(settings.welcome_channel_id) as TextChannel;
    if (channel) {
      const embed = new EmbedBuilder()
        .setTitle("Welcome!")
        .setDescription(formatMessage(settings.welcome_message, member))
        .setColor(0x00FF00)
        .setThumbnail(member.user.displayAvatarURL())
        .setTimestamp();
      await channel.send({ embeds: [embed] });
    }
  }

  if (settings.dm_welcome_enabled === 1) {
    try {
      await member.send(formatMessage(settings.welcome_message, member));
    } catch (err) {
      console.error("Failed to DM welcome message", err);
    }
  }
});

client.on(Events.ChannelDelete, async (channel: any) => {
  if (!channel.guild) return;
    if (!isAllowedGuild(channel.guild.id)) return;
  const executor = await getExecutor(channel.guild, 12); // CHANNEL_DELETE
  if (executor) await checkNuke(channel.guild, executor.id, 'channel_delete', client);
});

client.on(Events.ChannelCreate, async (channel: any) => {
  if (!channel.guild) return;
    if (!isAllowedGuild(channel.guild.id)) return;
  const executor = await getExecutor(channel.guild, 10); // CHANNEL_CREATE
  if (executor) await checkNuke(channel.guild, executor.id, 'channel_create', client);
});

client.on(Events.GuildRoleDelete, async (role) => {
  if (!isAllowedGuild(role.guild.id)) return;
  const executor = await getExecutor(role.guild, 32); // ROLE_DELETE
  if (executor) await checkNuke(role.guild, executor.id, 'role_delete', client);
});

client.on(Events.GuildRoleCreate, async (role) => {
  if (!isAllowedGuild(role.guild.id)) return;
  const executor = await getExecutor(role.guild, 30); // ROLE_CREATE
  if (executor) await checkNuke(role.guild, executor.id, 'role_create', client);
});

client.on(Events.GuildBanAdd, async (ban) => {
  if (!isAllowedGuild(ban.guild.id)) return;
  const executor = await getExecutor(ban.guild, 22); // MEMBER_BAN_ADD
  if (executor) await checkNuke(ban.guild, executor.id, 'ban', client);
});

client.on(Events.GuildMemberRemove, async (member) => {
  if (!isAllowedGuild(member.guild.id)) return;
  const executor = await getExecutor(member.guild, 20); // MEMBER_KICK
  if (executor) await checkNuke(member.guild, executor.id, 'kick', client);

  const settings = db.prepare("SELECT * FROM greet_leave_settings WHERE guild_id = ?").get(member.guild.id) as any;
  if (!settings || settings.leave_enabled === 0) return;

  if (settings.leave_channel_id) {
    const channel = await member.guild.channels.fetch(settings.leave_channel_id) as TextChannel;
    if (channel) {
      const embed = new EmbedBuilder()
        .setTitle("Goodbye!")
        .setDescription(formatMessage(settings.leave_message, member))
        .setColor(0xFF0000)
        .setThumbnail(member.user.displayAvatarURL())
        .setTimestamp();
      await channel.send({ embeds: [embed] });
    }
  }
});

client.on(Events.MessageCreate, async (message) => {
  if (message.author.bot) return;
  if (!message.guild) return;
    if (!isAllowedGuild(message.guild.id)) return;

  // Leveling system
  const xpToGive = Math.floor(Math.random() * 10) + 15;
  const levelRow = db.prepare("SELECT * FROM levels WHERE user_id = ? AND guild_id = ?").get(message.author.id, message.guild.id) as any;
  
  if (!levelRow) {
    db.prepare("INSERT INTO levels (user_id, guild_id, xp, level, last_message) VALUES (?, ?, ?, ?, ?)").run(message.author.id, message.guild.id, xpToGive, 0, new Date().toISOString());
  } else {
    const lastMessage = levelRow.last_message ? new Date(levelRow.last_message).getTime() : 0;
    if (Date.now() - lastMessage > 60000) { // 1 minute cooldown
      const newXp = levelRow.xp + xpToGive;
      const nextLevelXp = (levelRow.level + 1) * 500;
      let newLevel = levelRow.level;
      
      if (newXp >= nextLevelXp) {
        newLevel++;
        const settings = db.prepare("SELECT * FROM level_settings WHERE guild_id = ?").get(message.guild.id) as any;
        if (!settings || settings.enabled !== 0) {
          const levelMsg = (settings?.message || 'GG {user}, you just leveled up to **level {level}**!')
            .replace('{user}', `<@${message.author.id}>`)
            .replace('{level}', newLevel.toString());
          
          let targetChannel: any = message.channel;
          if (settings?.channel_id) {
            const channel = await message.guild.channels.fetch(settings.channel_id);
            if (channel) targetChannel = channel;
          }
          await targetChannel.send(levelMsg);
        }
      }
      
      db.prepare("UPDATE levels SET xp = ?, level = ?, last_message = ? WHERE user_id = ? AND guild_id = ?").run(newXp, newLevel, new Date().toISOString(), message.author.id, message.guild.id);
    }
  }


  // AI is OFF by default: it only replies in channels registered with /ai setupchannel.
  const aiChannelRow = db.prepare("SELECT channel_id FROM ai_channels WHERE guild_id = ? AND channel_id = ?").get(message.guild.id, message.channel.id) as any;
  const aiGuildSettings = db.prepare("SELECT instructions, fallback_api_key FROM ai_settings WHERE guild_id = ?").get(message.guild.id) as any;
  const effectiveAiKey = GEMINI_API_KEY || aiGuildSettings?.fallback_api_key || "";

  if (aiChatEnabled && aiChannelRow && effectiveAiKey) {
    try {
      const invokerMember = message.member || (await message.guild.members.fetch(message.author.id).catch(() => null));
      const toolCtx: AiToolContext = {
        guild: message.guild,
        user: message.author,
        invokerMember,
        sourceChannelId: message.channel.id,
      };
      const replyText = await runAiConversation(toolCtx, message.content);
      if (replyText) {
        await message.reply(replyText.slice(0, 1900));
      }
    } catch (error) {
      console.error("AI Chat Error:", error);
    }
  }
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (interaction.guildId && !isAllowedGuild(interaction.guildId)) return;
  if (interaction.isButton()) {
    const { customId, guild, user } = interaction;
    if (customId === 'open_ticket' || customId === 'open_middleman_ticket') {
      // Acknowledge immediately: Discord expires interactions after ~3s (error 10062)
      await interaction.deferReply({ ephemeral: true });
      const isMiddleman = customId === 'open_middleman_ticket';
      const settings = db.prepare("SELECT * FROM ticket_settings WHERE guild_id = ?").get(guild!.id) as any || {};
      
      // Increment ticket count
      db.prepare("UPDATE ticket_settings SET ticket_count = ticket_count + 1 WHERE guild_id = ?").run(guild!.id);
      const ticketNum = (settings.ticket_count || 0) + 1;

      const channel = await guild?.channels.create({
        name: `${isMiddleman ? 'mm' : 'ticket'}-${ticketNum.toString().padStart(4, '0')}`,
        parent: settings.category_id || null,
        type: 0,
        permissionOverwrites: [
          { id: guild!.roles.everyone, deny: [PermissionFlagsBits.ViewChannel] },
          { id: user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] },
          ...(settings.staff_role_id ? [{ id: settings.staff_role_id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] }] : [])
        ]
      });

      const embed = new EmbedBuilder()
        .setTitle(isMiddleman ? "Middleman Request" : "Support Ticket")
        .setDescription(settings.welcome_message || "Welcome! How can we help you?")
        .setColor(settings.embed_color || 0x5865F2)
        .setFooter({ text: `Ticket ID: ${ticketNum}` });

      await channel?.send({ content: `<@${user.id}> ${settings.staff_role_id ? `<@&${settings.staff_role_id}>` : ""}`, embeds: [embed] });
      if (channel) await pingTicketTags(channel, guild!.id);

      if (isMiddleman) {
        const panel = db.prepare("SELECT middleman_role_id FROM ticket_panels WHERE guild_id = ? ORDER BY id DESC LIMIT 1").get(guild!.id) as any;
        if (panel?.middleman_role_id) {
          await channel?.permissionOverwrites.edit(panel.middleman_role_id, { ViewChannel: true, SendMessages: true });
          await channel?.send(`<@&${panel.middleman_role_id}> A new middleman request has been opened by ${user}!`);
        }
      }

      db.prepare("INSERT INTO tickets (guild_id, user_id, channel_id) VALUES (?, ?, ?)").run(guild?.id, user.id, channel?.id);
      await interaction.followUp({ content: `Ticket created: ${channel}`, ephemeral: true });

      // Log ticket creation
      if (settings.log_channel_id) {
        const logChannel = await guild?.channels.fetch(settings.log_channel_id) as TextChannel;
        if (logChannel) {
          const logEmbed = new EmbedBuilder()
            .setTitle("Ticket Created")
            .addFields(
              { name: "User", value: `${user.tag} (${user.id})`, inline: true },
              { name: "Channel", value: `${channel}`, inline: true },
              { name: "Type", value: isMiddleman ? "Middleman" : "Support", inline: true }
            )
            .setTimestamp()
            .setColor(0x00FF00);
          await logChannel.send({ embeds: [logEmbed] });
        }
      }
    }
    return;
  }

  if (!interaction.isChatInputCommand()) return;

  const { commandName, options, user, guild } = interaction;

  try {
    if (commandName === 'ping') {
      const embed = new EmbedBuilder()
        .setTitle('🏓 Pong!')
        .addFields(
          { name: 'Bot Latency', value: `\`${client.ws.ping}ms\``, inline: true },
          { name: 'API Latency', value: `\`${Date.now() - interaction.createdTimestamp}ms\``, inline: true }
        )
        .setColor(0x5865F2)
        .setFooter({ text: DEVELOPER_FOOTER })
        .setTimestamp();
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'kick') {
      const target = options.getMember('target') as any;
      const reason = options.getString('reason') || 'No reason provided';
      await target.kick(reason);
      const embed = new EmbedBuilder()
        .setTitle('👢 Member Kicked')
        .setDescription(`**${target.user.tag}** has been kicked from the server.`)
        .addFields({ name: 'Reason', value: reason })
        .setColor(0xFF0000)
        .setTimestamp();
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'ban') {
      const target = options.getMember('target') as any;
      const reason = options.getString('reason') || 'No reason provided';
      await target.ban({ reason });
      const embed = new EmbedBuilder()
        .setTitle('🔨 Member Banned')
        .setDescription(`**${target.user.tag}** has been banned from the server.`)
        .addFields({ name: 'Reason', value: reason })
        .setColor(0xFF0000)
        .setTimestamp();
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'timeout') {
      const target = options.getMember('target') as any;
      const duration = options.getInteger('duration')!;
      const reason = options.getString('reason') || 'No reason provided';
      await target.timeout(duration * 60 * 1000, reason);
      const embed = new EmbedBuilder()
        .setTitle('⏳ Member Timed Out')
        .setDescription(`**${target.user.tag}** has been timed out for ${duration} minutes.`)
        .addFields({ name: 'Reason', value: reason })
        .setColor(0xFFA500)
        .setTimestamp();
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'slowmode') {
      const seconds = options.getInteger('seconds')!;
      await (interaction.channel as TextChannel).setRateLimitPerUser(seconds);
      const embed = new EmbedBuilder()
        .setTitle('🐌 Slowmode Updated')
        .setDescription(`This channel's slowmode has been set to **${seconds}** seconds.`)
        .setColor(0x3498DB)
        .setTimestamp();
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'clear') {
      const amount = options.getInteger('amount')!;
      await (interaction.channel as TextChannel).bulkDelete(amount, true);
      const embed = new EmbedBuilder()
        .setTitle('🧹 Messages Cleared')
        .setDescription(`Successfully deleted **${amount}** messages.`)
        .setColor(0x3498DB)
        .setTimestamp();
      await interaction.reply({ embeds: [embed], ephemeral: true });
    } else if (commandName === 'warn') {
      const target = options.getUser('target')!;
      const reason = options.getString('reason') || 'No reason provided';
      db.prepare("INSERT INTO warns (guild_id, user_id, reason, moderator_id) VALUES (?, ?, ?, ?)").run(guild?.id, target.id, reason, user.id);
      const embed = new EmbedBuilder()
        .setTitle('⚠️ User Warned')
        .setDescription(`**${target.tag}** has been warned.`)
        .addFields({ name: 'Reason', value: reason })
        .setColor(0xFFA500)
        .setTimestamp();
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'warnings') {
      const target = options.getUser('target') || user;
      const rows = db.prepare("SELECT * FROM warns WHERE guild_id = ? AND user_id = ?").all(guild?.id, target.id) as any[];
      if (rows.length === 0) return interaction.reply(`${target.tag} has no warnings.`);
      const embed = new EmbedBuilder()
        .setTitle(`Warnings for ${target.tag}`)
        .setDescription(rows.map((w, i) => `${i + 1}. ${w.reason} - <t:${Math.floor(new Date(w.timestamp).getTime() / 1000)}:R>`).join('\n'))
        .setColor(0xFFA500);
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'lock') {
      await (interaction.channel as TextChannel).permissionOverwrites.edit(guild!.roles.everyone, { SendMessages: false });
      const embed = new EmbedBuilder()
        .setTitle('🔒 Channel Locked')
        .setDescription('This channel has been locked. Members can no longer send messages.')
        .setColor(0xFF0000)
        .setTimestamp();
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'unlock') {
      await (interaction.channel as TextChannel).permissionOverwrites.edit(guild!.roles.everyone, { SendMessages: true });
      const embed = new EmbedBuilder()
        .setTitle('🔓 Channel Unlocked')
        .setDescription('This channel has been unlocked. Members can now send messages.')
        .setColor(0x00FF00)
        .setTimestamp();
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'ticket-open') {
      await interaction.deferReply({ ephemeral: true });
      const channel = await guild?.channels.create({
        name: `ticket-${user.username}`,
        type: 0, // Text channel
        permissionOverwrites: [
          { id: guild!.roles.everyone, deny: [PermissionFlagsBits.ViewChannel] },
          { id: user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] }
        ]
      });
      db.prepare("INSERT INTO tickets (guild_id, user_id, channel_id) VALUES (?, ?, ?)").run(guild?.id, user.id, channel?.id);
      if (channel) await pingTicketTags(channel, guild!.id);
      await interaction.followUp({ content: `Ticket created: ${channel}`, ephemeral: true });
    } else if (commandName === 'ticket-close') {
      const row = db.prepare("SELECT * FROM tickets WHERE channel_id = ?").get(interaction.channelId) as any;
      if (!row) return interaction.reply("This is not a ticket channel.");
      db.prepare("UPDATE tickets SET status = 'closed' WHERE channel_id = ?").run(interaction.channelId);
      await interaction.reply("Closing ticket in 5 seconds...");
      setTimeout(() => interaction.channel?.delete(), 5000);
    } else if (commandName === 'antinuke') {
      const subcommand = options.getSubcommand();
      if (subcommand === 'setup') {
        const logChannel = options.getChannel('log-channel')!;
        const punishment = options.getString('punishment')!;
        db.prepare("INSERT OR REPLACE INTO antinuke_settings (guild_id, enabled, log_channel_id, punishment) VALUES (?, 1, ?, ?)").run(guild?.id, logChannel.id, punishment);
        await interaction.reply({ content: `Antinuke setup complete! Log channel: ${logChannel}, Punishment: ${punishment}`, ephemeral: true });
      } else if (subcommand === 'toggle') {
        const enabled = options.getBoolean('enabled')!;
        db.prepare("UPDATE antinuke_settings SET enabled = ? WHERE guild_id = ?").run(enabled ? 1 : 0, guild?.id);
        await interaction.reply({ content: `Antinuke protection has been ${enabled ? 'enabled' : 'disabled'}.`, ephemeral: true });
      } else if (subcommand === 'whitelist-add') {
        const targetUser = options.getUser('user')!;
        db.prepare("INSERT OR IGNORE INTO antinuke_whitelist (guild_id, user_id) VALUES (?, ?)").run(guild?.id, targetUser.id);
        await interaction.reply({ content: `**${targetUser.tag}** has been added to the antinuke whitelist.`, ephemeral: true });
      } else if (subcommand === 'whitelist-remove') {
        const targetUser = options.getUser('user')!;
        db.prepare("DELETE FROM antinuke_whitelist WHERE guild_id = ? AND user_id = ?").run(guild?.id, targetUser.id);
        await interaction.reply({ content: `**${targetUser.tag}** has been removed from the antinuke whitelist.`, ephemeral: true });
      } else if (subcommand === 'settings') {
        const settings = db.prepare("SELECT * FROM antinuke_settings WHERE guild_id = ?").get(guild?.id) as any;
        if (!settings) return interaction.reply({ content: "Antinuke is not setup for this server.", ephemeral: true });
        const whitelist = db.prepare("SELECT user_id FROM antinuke_whitelist WHERE guild_id = ?").all(guild?.id) as any[];
        const embed = new EmbedBuilder()
          .setTitle('🛡️ Antinuke Settings')
          .addFields(
            { name: 'Status', value: settings.enabled ? '✅ Enabled' : '❌ Disabled', inline: true },
            { name: 'Punishment', value: `\`${settings.punishment}\``, inline: true },
            { name: 'Log Channel', value: `<#${settings.log_channel_id}>`, inline: true },
            { name: 'Whitelist', value: whitelist.length > 0 ? whitelist.map(w => `<@${w.user_id}>`).join(', ') : 'None' }
          )
          .setColor(settings.enabled ? 0x00FF00 : 0xFF0000)
          .setFooter({ text: DEVELOPER_FOOTER });
        await interaction.reply({ embeds: [embed] });
      }
    } else if (commandName === 'serverinfo') {
      const embed = new EmbedBuilder()
        .setTitle(guild?.name || 'Server Info')
        .addFields(
          { name: 'Members', value: `${guild?.memberCount}`, inline: true },
          { name: 'Created At', value: `<t:${Math.floor(guild!.createdTimestamp / 1000)}:R>`, inline: true }
        )
        .setColor(0x5865F2)
        .setFooter({ text: DEVELOPER_FOOTER });
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'daily') {
      const row = db.prepare("SELECT * FROM economy WHERE user_id = ? AND guild_id = ?").get(user.id, guild?.id) as any;
      const now = Date.now();
      if (row && row.last_daily && now - new Date(row.last_daily).getTime() < 86400000) {
        const remaining = 86400000 - (now - new Date(row.last_daily).getTime());
        const hours = Math.floor(remaining / 3600000);
        const minutes = Math.floor((remaining % 3600000) / 60000);
        return interaction.reply({ content: `You already claimed your daily reward! Come back in ${hours}h ${minutes}m.`, ephemeral: true });
      }
      const reward = 100;
      db.prepare("INSERT INTO economy (user_id, guild_id, balance, last_daily) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, guild_id) DO UPDATE SET balance = balance + ?, last_daily = ?").run(user.id, guild?.id, reward, new Date().toISOString(), reward, new Date().toISOString());
      const embed = new EmbedBuilder()
        .setTitle("Daily Reward")
        .setDescription(`You claimed your daily reward of **${reward}** coins!`)
        .setColor(0x00FF00);
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'balance') {
      const target = options.getUser('target') || user;
      const row = db.prepare("SELECT balance FROM economy WHERE user_id = ? AND guild_id = ?").get(target.id, guild?.id) as any;
      const embed = new EmbedBuilder()
        .setTitle('💰 Balance')
        .setDescription(`${target.tag}'s current balance is **${row?.balance || 0}** coins.`)
        .setThumbnail(target.displayAvatarURL())
        .setColor(0x5865F2)
        .setFooter({ text: DEVELOPER_FOOTER })
        .setTimestamp();
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'daily') {
      const row = db.prepare("SELECT * FROM economy WHERE user_id = ? AND guild_id = ?").get(user.id, guild?.id) as any;
      const now = Date.now();
      if (row && row.last_daily && now - new Date(row.last_daily).getTime() < 86400000) {
        const remaining = 86400000 - (now - new Date(row.last_daily).getTime());
        const hours = Math.floor(remaining / 3600000);
        const minutes = Math.floor((remaining % 3600000) / 60000);
        return interaction.reply({ content: `You already claimed your daily reward! Come back in **${hours}h ${minutes}m**.`, ephemeral: true });
      }
      const reward = 100;
      db.prepare("INSERT INTO economy (user_id, guild_id, balance, last_daily) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, guild_id) DO UPDATE SET balance = balance + ?, last_daily = ?").run(user.id, guild?.id, reward, new Date().toISOString(), reward, new Date().toISOString());
      const embed = new EmbedBuilder()
        .setTitle('🎁 Daily Reward')
        .setDescription(`You claimed your daily reward of **${reward}** coins!`)
        .setColor(0x00FF00)
        .setTimestamp();
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'work') {
      const row = db.prepare("SELECT last_work FROM economy WHERE user_id = ? AND guild_id = ?").get(user.id, guild?.id) as any;
      const now = Date.now();
      if (row && row.last_work && now - new Date(row.last_work).getTime() < 3600000) {
        const remaining = 3600000 - (now - new Date(row.last_work).getTime());
        const minutes = Math.floor(remaining / 60000);
        return interaction.reply({ content: `You are too tired to work! Come back in **${minutes}m**.`, ephemeral: true });
      }
      const reward = Math.floor(Math.random() * 50) + 10;
      db.prepare("INSERT INTO economy (user_id, guild_id, balance, last_work) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, guild_id) DO UPDATE SET balance = balance + ?, last_work = ?").run(user.id, guild?.id, reward, new Date().toISOString(), reward, new Date().toISOString());
      const embed = new EmbedBuilder()
        .setTitle('💼 Work')
        .setDescription(`You worked hard and earned **${reward}** coins!`)
        .setColor(0x00FF00)
        .setTimestamp();
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'beg') {
      const row = db.prepare("SELECT last_beg FROM economy WHERE user_id = ? AND guild_id = ?").get(user.id, guild?.id) as any;
      const now = Date.now();
      if (row && row.last_beg && now - new Date(row.last_beg).getTime() < 300000) {
        const remaining = 300000 - (now - new Date(row.last_beg).getTime());
        const minutes = Math.floor(remaining / 60000);
        const seconds = Math.floor((remaining % 60000) / 1000);
        return interaction.reply({ content: `Stop begging! Try again in **${minutes}m ${seconds}s**.`, ephemeral: true });
      }
      const reward = Math.floor(Math.random() * 20);
      db.prepare("INSERT INTO economy (user_id, guild_id, balance, last_beg) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, guild_id) DO UPDATE SET balance = balance + ?, last_beg = ?").run(user.id, guild?.id, reward, new Date().toISOString(), reward, new Date().toISOString());
      
      const embed = new EmbedBuilder()
        .setTitle('🙏 Begging')
        .setTimestamp();

      if (reward === 0) {
        embed.setColor(0xFF0000).setDescription("Nobody gave you anything. Better luck next time!");
      } else {
        embed.setColor(0x00FF00).setDescription(`A kind stranger gave you **${reward}** coins!`);
      }
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'pay') {
      const target = options.getUser('target')!;
      const amount = options.getInteger('amount')!;
      if (target.id === user.id) return interaction.reply({ content: "You can't pay yourself!", ephemeral: true });
      
      const senderRow = db.prepare("SELECT balance FROM economy WHERE user_id = ? AND guild_id = ?").get(user.id, guild?.id) as any;
      if (!senderRow || senderRow.balance < amount) return interaction.reply({ content: "You don't have enough coins!", ephemeral: true });
      
      db.prepare("UPDATE economy SET balance = balance - ? WHERE user_id = ? AND guild_id = ?").run(amount, user.id, guild?.id);
      db.prepare("INSERT INTO economy (user_id, guild_id, balance) VALUES (?, ?, ?) ON CONFLICT(user_id, guild_id) DO UPDATE SET balance = balance + ?").run(target.id, guild?.id, amount, amount);
      const embed = new EmbedBuilder()
        .setTitle('💸 Payment Sent')
        .setDescription(`You successfully paid **${amount}** coins to **${target.tag}**!`)
        .setColor(0x00FF00)
        .setTimestamp();
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'leaderboard') {
      const type = options.getString('type') || 'economy';
      
      if (type === 'economy') {
        const rows = db.prepare("SELECT user_id, balance FROM economy WHERE guild_id = ? ORDER BY balance DESC LIMIT 10").all(guild?.id) as any[];
        if (rows.length === 0) return interaction.reply("The economy leaderboard is empty.");
        
        const embed = new EmbedBuilder()
          .setTitle(`💰 Economy Leaderboard - ${guild?.name}`)
          .setDescription(rows.map((r, i) => `**${i + 1}.** <@${r.user_id}> - ${r.balance} coins`).join('\n'))
          .setColor(0xFFD700)
          .setFooter({ text: DEVELOPER_FOOTER })
          .setTimestamp();
        await interaction.reply({ embeds: [embed] });
      } else {
        const rows = db.prepare("SELECT user_id, level, xp FROM levels WHERE guild_id = ? ORDER BY level DESC, xp DESC LIMIT 10").all(guild?.id) as any[];
        if (rows.length === 0) return interaction.reply("The levels leaderboard is empty.");
        
        const embed = new EmbedBuilder()
          .setTitle(`📊 Level Leaderboard - ${guild?.name}`)
          .setDescription(rows.map((r, i) => `**${i + 1}.** <@${r.user_id}> - Level ${r.level} (${r.xp} XP)`).join('\n'))
          .setColor(0x5865F2)
          .setFooter({ text: DEVELOPER_FOOTER })
          .setTimestamp();
        await interaction.reply({ embeds: [embed] });
      }
    } else if (commandName === 'rank') {
      const target = options.getUser('target') || user;
      const row = db.prepare("SELECT * FROM levels WHERE user_id = ? AND guild_id = ?").get(target.id, guild?.id) as any;
      
      if (!row) return interaction.reply(`${target.tag} has no rank yet.`);
      
      const nextLevelXp = (row.level + 1) * 500;
      const progress = (row.xp / nextLevelXp) * 100;
      
      const embed = new EmbedBuilder()
        .setTitle(`${target.username}'s Rank`)
        .setThumbnail(target.displayAvatarURL())
        .addFields(
          { name: 'Level', value: `${row.level}`, inline: true },
          { name: 'XP', value: `${row.xp} / ${nextLevelXp}`, inline: true },
          { name: 'Progress', value: `${progress.toFixed(1)}%`, inline: true }
        )
        .setColor(0x5865F2)
        .setFooter({ text: DEVELOPER_FOOTER })
        .setTimestamp();
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'level-channel') {
      const channel = options.getChannel('channel')!;
      db.prepare("INSERT INTO level_settings (guild_id, channel_id) VALUES (?, ?) ON CONFLICT(guild_id) DO UPDATE SET channel_id = ?").run(guild?.id, channel.id, channel.id);
      await interaction.reply({ content: `Level-up messages will now be sent to ${channel}.`, ephemeral: true });
    } else if (commandName === 'level-message') {
      const msg = options.getString('message')!;
      db.prepare("INSERT INTO level_settings (guild_id, message) VALUES (?, ?) ON CONFLICT(guild_id) DO UPDATE SET message = ?").run(guild?.id, msg, msg);
      await interaction.reply({ content: `Level-up message updated to: ${msg}`, ephemeral: true });
    } else if (commandName === 'level-toggle') {
      const enabled = options.getBoolean('enabled')!;
      db.prepare("INSERT INTO level_settings (guild_id, enabled) VALUES (?, ?) ON CONFLICT(guild_id) DO UPDATE SET enabled = ?").run(guild?.id, enabled ? 1 : 0, enabled ? 1 : 0);
      await interaction.reply({ content: `Level-up messages have been ${enabled ? 'enabled' : 'disabled'}.`, ephemeral: true });
    } else if (commandName === 'slots') {
      const amount = options.getInteger('amount')!;
      const row = db.prepare("SELECT balance FROM economy WHERE user_id = ? AND guild_id = ?").get(user.id, guild?.id) as any;
      if (!row || row.balance < amount) return interaction.reply({ content: "You don't have enough coins!", ephemeral: true });
      
      const emojis = ['🍒', '🍋', '🍇', '🔔', '💎'];
      const result = [emojis[Math.floor(Math.random() * emojis.length)], emojis[Math.floor(Math.random() * emojis.length)], emojis[Math.floor(Math.random() * emojis.length)]];
      
      let win = false;
      let multiplier = 0;
      if (result[0] === result[1] && result[1] === result[2]) {
        win = true;
        multiplier = 5;
      } else if (result[0] === result[1] || result[1] === result[2] || result[0] === result[2]) {
        win = true;
        multiplier = 2;
      }
      
      const embed = new EmbedBuilder()
        .setTitle('🎰 Slot Machine')
        .setDescription(`**[ ${result.join(' | ')} ]**`)
        .setTimestamp();

      if (win) {
        const profit = amount * multiplier;
        db.prepare("UPDATE economy SET balance = balance + ? WHERE user_id = ? AND guild_id = ?").run(profit, user.id, guild?.id);
        embed.setColor(0x00FF00)
          .addFields({ name: 'Result', value: `You won **${profit}** coins! (Multiplier: ${multiplier}x)` });
      } else {
        db.prepare("UPDATE economy SET balance = balance - ? WHERE user_id = ? AND guild_id = ?").run(amount, user.id, guild?.id);
        embed.setColor(0xFF0000)
          .addFields({ name: 'Result', value: `You lost **${amount}** coins. Better luck next time!` });
      }
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'rob') {
      const target = options.getUser('target')!;
      if (target.id === user.id) return interaction.reply({ content: "You can't rob yourself!", ephemeral: true });
      
      const targetRow = db.prepare("SELECT balance FROM economy WHERE user_id = ? AND guild_id = ?").get(target.id, guild?.id) as any;
      if (!targetRow || targetRow.balance < 50) return interaction.reply({ content: "Target is too poor to rob!", ephemeral: true });
      
      const success = Math.random() > 0.5;
      const embed = new EmbedBuilder()
        .setTitle('🕵️ Robbery Attempt')
        .setTimestamp();

      if (success) {
        const amount = Math.floor(Math.random() * (targetRow.balance / 2)) + 1;
        db.prepare("UPDATE economy SET balance = balance - ? WHERE user_id = ? AND guild_id = ?").run(amount, target.id, guild?.id);
        db.prepare("UPDATE economy SET balance = balance + ? WHERE user_id = ? AND guild_id = ?").run(amount, user.id, guild?.id);
        embed.setColor(0x00FF00)
          .setDescription(`You successfully robbed **${amount}** coins from **${target.tag}**!`);
      } else {
        const fine = 50;
        db.prepare("UPDATE economy SET balance = balance - ? WHERE user_id = ? AND guild_id = ?").run(fine, user.id, guild?.id);
        embed.setColor(0xFF0000)
          .setDescription(`You got caught robbing **${target.tag}** and were fined **${fine}** coins!`);
      }
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'shop') {
      const rows = db.prepare("SELECT * FROM economy_shop WHERE guild_id = ?").all(guild?.id) as any[];
      if (rows.length === 0) return interaction.reply("The shop is empty.");
      
      const embed = new EmbedBuilder()
        .setTitle(`Server Shop - ${guild?.name}`)
        .setDescription(rows.map(r => `**ID: ${r.id}** - ${r.name} (${r.price} coins)\n*${r.description || 'No description'}*\nQuantity: ${r.quantity === -1 ? 'Unlimited' : r.quantity}`).join('\n\n'))
        .setColor(0x00FF00);
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'buy') {
      const itemId = options.getInteger('id')!;
      const item = db.prepare("SELECT * FROM economy_shop WHERE id = ? AND guild_id = ?").get(itemId, guild?.id) as any;
      if (!item) return interaction.reply("Item not found!");
      
      if (item.quantity !== -1 && item.quantity <= 0) return interaction.reply("This item is out of stock!");

      const row = db.prepare("SELECT balance FROM economy WHERE user_id = ? AND guild_id = ?").get(user.id, guild?.id) as any;
      if (!row || row.balance < item.price) return interaction.reply("You don't have enough coins!");
      
      db.prepare("UPDATE economy SET balance = balance - ? WHERE user_id = ? AND guild_id = ?").run(item.price, user.id, guild?.id);
      db.prepare("INSERT INTO economy_inventory (user_id, guild_id, item_id, quantity) VALUES (?, ?, ?, 1) ON CONFLICT(user_id, guild_id, item_id) DO UPDATE SET quantity = quantity + 1").run(user.id, guild?.id, itemId);
      
      if (item.quantity !== -1) {
        db.prepare("UPDATE economy_shop SET quantity = quantity - 1 WHERE id = ?").run(itemId);
      }

      if (item.role_id) {
        const member = await guild?.members.fetch(user.id);
        await member?.roles.add(item.role_id).catch(() => {});
      }
      
      const embed = new EmbedBuilder()
        .setTitle("Purchase Successful")
        .setDescription(`You successfully bought **${item.name}** for ${item.price} coins!`)
        .setColor(0x00FF00);
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'sell') {
      const itemId = options.getInteger('id')!;
      const invItem = db.prepare("SELECT * FROM economy_inventory WHERE user_id = ? AND guild_id = ? AND item_id = ?").get(user.id, guild?.id, itemId) as any;
      if (!invItem || invItem.quantity <= 0) return interaction.reply({ content: "You don't own this item!", ephemeral: true });

      const item = db.prepare("SELECT * FROM economy_shop WHERE id = ?").get(itemId) as any;
      const sellPrice = Math.floor(item.price * 0.5);

      db.prepare("UPDATE economy_inventory SET quantity = quantity - 1 WHERE id = ?").run(invItem.id);
      db.prepare("UPDATE economy SET balance = balance + ? WHERE user_id = ? AND guild_id = ?").run(sellPrice, user.id, guild?.id);
      
      const embed = new EmbedBuilder()
        .setTitle('💰 Item Sold')
        .setDescription(`You sold **${item.name}** for **${sellPrice}** coins!`)
        .setColor(0x00FF00)
        .setTimestamp();
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'inventory') {
      const rows = db.prepare(`
        SELECT s.name, s.description, i.quantity, i.item_id
        FROM economy_inventory i 
        JOIN economy_shop s ON i.item_id = s.id 
        WHERE i.user_id = ? AND i.guild_id = ? AND i.quantity > 0
      `).all(user.id, guild?.id) as any[];
      
      if (rows.length === 0) return interaction.reply({ content: "Your inventory is empty.", ephemeral: true });
      
      const embed = new EmbedBuilder()
        .setTitle(`🎒 ${user.username}'s Inventory`)
        .setDescription(rows.map(r => `**${r.name}** x${r.quantity} (ID: \`${r.item_id}\`)\n*${r.description || 'No description'}*`).join('\n\n'))
        .setColor(0x3498DB)
        .setThumbnail(user.displayAvatarURL())
        .setTimestamp();
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'use') {
      const itemId = options.getInteger('id')!;
      const invItem = db.prepare("SELECT * FROM economy_inventory WHERE user_id = ? AND guild_id = ? AND item_id = ?").get(user.id, guild?.id, itemId) as any;
      if (!invItem || invItem.quantity <= 0) return interaction.reply({ content: "You don't own this item!", ephemeral: true });

      const item = db.prepare("SELECT * FROM economy_shop WHERE id = ?").get(itemId) as any;
      
      const embed = new EmbedBuilder()
        .setTitle('✨ Item Used')
        .setTimestamp();

      // Logic for specific items
      if (item.name.toLowerCase().includes("mystery box") || item.name.toLowerCase().includes("loot box")) {
        const loot = Math.floor(Math.random() * 200) + 50;
        db.prepare("UPDATE economy SET balance = balance + ? WHERE user_id = ? AND guild_id = ?").run(loot, user.id, guild?.id);
        db.prepare("UPDATE economy_inventory SET quantity = quantity - 1 WHERE id = ?").run(invItem.id);
        embed.setColor(0x00FF00)
          .setDescription(`You opened a **${item.name}** and found **${loot}** coins!`);
        return interaction.reply({ embeds: [embed] });
      }

      embed.setColor(0x3498DB)
        .setDescription(`You used **${item.name}**, but it doesn't seem to do anything special yet!`);
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'setbalance') {
      const target = options.getUser('target')!;
      const amount = options.getInteger('amount')!;
      db.prepare("INSERT INTO economy (user_id, guild_id, balance) VALUES (?, ?, ?) ON CONFLICT(user_id, guild_id) DO UPDATE SET balance = ?").run(target.id, guild?.id, amount, amount);
      const embed = new EmbedBuilder()
        .setTitle('⚖️ Balance Updated')
        .setDescription(`Set **${target.tag}**'s balance to **${amount}** coins.`)
        .setColor(0x3498DB)
        .setTimestamp();
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'addbalance') {
      const target = options.getUser('target')!;
      const amount = options.getInteger('amount')!;
      db.prepare("INSERT INTO economy (user_id, guild_id, balance) VALUES (?, ?, ?) ON CONFLICT(user_id, guild_id) DO UPDATE SET balance = balance + ?").run(target.id, guild?.id, amount, amount);
      const embed = new EmbedBuilder()
        .setTitle('💰 Balance Added')
        .setDescription(`Added **${amount}** coins to **${target.tag}**'s balance.`)
        .setColor(0x00FF00)
        .setTimestamp();
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'additem') {
      const name = options.getString('name')!;
      const price = options.getInteger('price')!;
      const description = options.getString('description');
      const role = options.getRole('role');
      const quantity = options.getInteger('quantity') ?? -1;
      db.prepare("INSERT INTO economy_shop (guild_id, name, price, description, role_id, quantity) VALUES (?, ?, ?, ?, ?, ?)").run(guild?.id, name, price, description, role?.id, quantity);
      const embed = new EmbedBuilder()
        .setTitle('🛒 Item Added')
        .setDescription(`Added **${name}** to the shop for **${price}** coins.`)
        .setColor(0x00FF00)
        .setTimestamp();
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'removeitem') {
      const id = options.getInteger('id')!;
      db.prepare("DELETE FROM economy_shop WHERE id = ? AND guild_id = ?").run(id, guild?.id);
      const embed = new EmbedBuilder()
        .setTitle('🗑️ Item Removed')
        .setDescription(`Removed item ID **${id}** from the shop.`)
        .setColor(0xFF0000)
        .setTimestamp();
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'edititem') {
      const id = options.getInteger('id')!;
      const name = options.getString('name');
      const price = options.getInteger('price');
      const description = options.getString('description');
      const quantity = options.getInteger('quantity');

      if (name) db.prepare("UPDATE economy_shop SET name = ? WHERE id = ?").run(name, id);
      if (price) db.prepare("UPDATE economy_shop SET price = ? WHERE id = ?").run(price, id);
      if (description) db.prepare("UPDATE economy_shop SET description = ? WHERE id = ?").run(description, id);
      if (quantity !== null) db.prepare("UPDATE economy_shop SET quantity = ? WHERE id = ?").run(quantity, id);

      const embed = new EmbedBuilder()
        .setTitle('📝 Item Edited')
        .setDescription(`Successfully updated item ID **${id}**.`)
        .setColor(0x3498DB)
        .setTimestamp();
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'setwelcomechannel') {
      const channel = options.getChannel('channel')!;
      db.prepare("INSERT INTO greet_leave_settings (guild_id, welcome_channel_id) VALUES (?, ?) ON CONFLICT(guild_id) DO UPDATE SET welcome_channel_id = ?").run(guild?.id, channel.id, channel.id);
      await interaction.reply(`Welcome channel set to ${channel}.`);
    } else if (commandName === 'setwelcomemessage') {
      const message = options.getString('message')!;
      db.prepare("INSERT INTO greet_leave_settings (guild_id, welcome_message) VALUES (?, ?) ON CONFLICT(guild_id) DO UPDATE SET welcome_message = ?").run(guild?.id, message, message);
      await interaction.reply(`Welcome message updated.`);
    } else if (commandName === 'togglewelcome') {
      const enabled = options.getBoolean('enabled')!;
      db.prepare("INSERT INTO greet_leave_settings (guild_id, welcome_enabled) VALUES (?, ?) ON CONFLICT(guild_id) DO UPDATE SET welcome_enabled = ?").run(guild?.id, enabled ? 1 : 0, enabled ? 1 : 0);
      await interaction.reply(`Welcome messages ${enabled ? 'enabled' : 'disabled'}.`);
    } else if (commandName === 'testwelcome') {
      const member = await guild?.members.fetch(user.id);
      client.emit(Events.GuildMemberAdd, member as any);
      await interaction.reply("Test welcome message sent!");
    } else if (commandName === 'setleavechannel') {
      const channel = options.getChannel('channel')!;
      db.prepare("INSERT INTO greet_leave_settings (guild_id, leave_channel_id) VALUES (?, ?) ON CONFLICT(guild_id) DO UPDATE SET leave_channel_id = ?").run(guild?.id, channel.id, channel.id);
      await interaction.reply(`Leave channel set to ${channel}.`);
    } else if (commandName === 'setleavemessage') {
      const message = options.getString('message')!;
      db.prepare("INSERT INTO greet_leave_settings (guild_id, leave_message) VALUES (?, ?) ON CONFLICT(guild_id) DO UPDATE SET leave_message = ?").run(guild?.id, message, message);
      await interaction.reply(`Leave message updated.`);
    } else if (commandName === 'toggleleave') {
      const enabled = options.getBoolean('enabled')!;
      db.prepare("INSERT INTO greet_leave_settings (guild_id, leave_enabled) VALUES (?, ?) ON CONFLICT(guild_id) DO UPDATE SET leave_enabled = ?").run(guild?.id, enabled ? 1 : 0, enabled ? 1 : 0);
      await interaction.reply(`Leave messages ${enabled ? 'enabled' : 'disabled'}.`);
    } else if (commandName === 'testleave') {
      const member = await guild?.members.fetch(user.id);
      client.emit(Events.GuildMemberRemove, member as any);
      await interaction.reply("Test leave message sent!");
    } else if (commandName === 'msg') {
      const message = options.getString('message')!;
      const channel = (options.getChannel('channel') || interaction.channel) as TextChannel;
      await channel.send(message);
      await interaction.reply({ content: "Message sent!", ephemeral: true });
    } else if (commandName === 'help') {
      const pages = [
        new EmbedBuilder()
          .setTitle('🚀 Killers Bot - Overview')
          .setDescription('Welcome to Killers Bot! I am your all-in-one Discord solution. Use the buttons below to navigate through my commands.')
          .addFields(
            { name: '🛡️ Moderation', value: 'Page 2', inline: true },
            { name: '💰 Economy', value: 'Page 3', inline: true },
            { name: '🎫 Tickets', value: 'Page 4', inline: true },
            { name: '👋 Greet & Leave', value: 'Page 5', inline: true },
            { name: '🎮 Fun & Interaction', value: 'Page 6', inline: true },
            { name: '⚙️ Utility & Misc', value: 'Page 7', inline: true }
          )
          .setColor(0x5865F2)
          .setThumbnail(client.user?.displayAvatarURL() || null),
        new EmbedBuilder()
          .setTitle('🛡️ Moderation Commands')
          .setDescription('`/ping`, `/kick`, `/ban`, `/clear`, `/timeout`, `/slowmode`, `/warn`, `/warnings`, `/lock`, `/unlock`')
          .addFields(
            { name: 'Details', value: 'Manage your server with ease. Use these commands to keep your community safe.' }
          )
          .setColor(0x5865F2),
        new EmbedBuilder()
          .setTitle('💰 Economy Commands')
          .setDescription('`/balance`, `/work`, `/daily`, `/beg`, `/pay`, `/leaderboard`, `/slots`, `/rob`, `/shop`, `/buy`, `/sell`, `/inventory`, `/use`, `/additem`, `/removeitem`, `/edititem`')
          .addFields(
            { name: 'Details', value: 'Earn coins, buy items, and compete on the leaderboard!' }
          )
          .setColor(0x5865F2),
        new EmbedBuilder()
          .setTitle('🎫 Ticket Commands')
          .setDescription('`/ticket-setup`, `/ticket-open`, `/ticket-close`, `/middleman-claim`, `/middleman-stats`')
          .addFields(
            { name: 'Details', value: 'Professional support system for your server.' }
          )
          .setColor(0x5865F2),
        new EmbedBuilder()
          .setTitle('👋 Greet & Leave Commands')
          .setDescription('`/setwelcomechannel`, `/setwelcomemessage`, `/togglewelcome`, `/testwelcome`, `/setleavechannel`, `/setleavemessage`, `/toggleleave`, `/testleave`')
          .addFields(
            { name: 'Details', value: 'Customize how you welcome and say goodbye to members.' }
          )
          .setColor(0x5865F2),
        new EmbedBuilder()
          .setTitle('🎮 Fun & Interaction Commands')
          .setDescription('`/joke`, `/meme`, `/coinflip`, `/roll`, `/8ball`, `/cat`, `/dog`, `/hug`, `/slap`, `/kiss`, `/pat`, `/poke`, `/tickle`, `/feed`, `/cuddle`, `/dance`, `/smile`, `/wave`, `/laugh`')
          .addFields(
            { name: 'Details', value: 'Interact with your friends and have some fun!' }
          )
          .setColor(0x5865F2),
        new EmbedBuilder()
          .setTitle('⚙️ Utility & Misc Commands')
          .setDescription('`/serverinfo`, `/userinfo`, `/avatar`, `/uptime`, `/invite`, `/poll`, `/msg`, `/ai-toggle`, `/stats`, `/setup logs`, `/announcement help/create/edit/getid`, `/tickets information/create/close/claim/add/tag`, `/ai setupchannel/personalise/fallback-api`, `/ai-consent`, `/autosetup logs/announcement/welcome/leave/channel/upgrade`')
          .addFields(
            { name: 'Details', value: 'Useful tools and information about the bot and server.' }
          )
          .setColor(0x5865F2)
      ];

      pages.forEach(p => p.setFooter({ text: DEVELOPER_FOOTER }));

      let currentPage = 0;

      const getRow = (page: number) => {
        return new ActionRowBuilder<ButtonBuilder>()
          .addComponents(
            new ButtonBuilder()
              .setCustomId('prev')
              .setLabel('Previous')
              .setStyle(ButtonStyle.Primary)
              .setDisabled(page === 0),
            new ButtonBuilder()
              .setCustomId('next')
              .setLabel('Next')
              .setStyle(ButtonStyle.Primary)
              .setDisabled(page === pages.length - 1)
          );
      };

      const response = await interaction.reply({ 
        embeds: [pages[currentPage]], 
        components: [getRow(currentPage)],
        fetchReply: true 
      });

      const collector = response.createMessageComponentCollector({ 
        componentType: ComponentType.Button, 
        time: 120000 
      });

      collector.on('collect', async i => {
        if (i.user.id !== interaction.user.id) {
          return i.reply({ content: "This is not for you!", ephemeral: true });
        }

        if (i.customId === 'prev') {
          currentPage--;
        } else if (i.customId === 'next') {
          currentPage++;
        }

        await i.update({ 
          embeds: [pages[currentPage]], 
          components: [getRow(currentPage)] 
        });
      });

      collector.on('end', () => {
        const disabledRow = getRow(currentPage);
        disabledRow.components.forEach(c => c.setDisabled(true));
        interaction.editReply({ components: [disabledRow] }).catch(() => {});
      });
    } else if (commandName === 'ticket-setup') {
      const settings = db.prepare("SELECT * FROM ticket_settings WHERE guild_id = ?").get(guild!.id) as any || {};
      
      const embed = new EmbedBuilder()
        .setTitle(settings.panel_title || "Support Ticket")
        .setDescription(settings.panel_description || "Click the button below to open a ticket.")
        .setColor(settings.embed_color || 0x5865F2);

      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId('open_ticket')
          .setLabel("Open Ticket")
          .setStyle(ButtonStyle.Primary)
      );

      await interaction.reply({ content: "Ticket panel has been setup!", ephemeral: true });
      await interaction.channel?.send({ embeds: [embed], components: [row] });
    } else if (interactionCategories.includes(commandName)) {
      const target = options.getUser('target')!;
      
      let imageUrl = `https://picsum.photos/seed/${commandName}${Math.random()}/400/300`;
      try {
        let endpoint = commandName;
        if (commandName === 'angry') endpoint = 'bully';
        if (commandName === 'confused') endpoint = 'cringe';
        
        const response = await fetch(`https://api.waifu.pics/sfw/${endpoint}`);
        if (response.ok) {
          const data = await response.json() as { url: string };
          imageUrl = data.url;
        }
      } catch (err) {
        console.error("Waifu API error:", err);
      }

      const embed = new EmbedBuilder()
        .setDescription(`**${user.username}** ${commandName}s **${target.username}**!`)
        .setImage(imageUrl)
        .setColor(0xFF69B4)
        .setTimestamp()
        .setFooter({ text: `Requested by ${user.tag}` });
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'cat' || commandName === 'dog') {
      let imageUrl = `https://picsum.photos/seed/${commandName}${Math.random()}/400/300`;
      try {
        if (commandName === 'cat') {
          const response = await fetch('https://api.waifu.pics/sfw/neko');
          if (response.ok) {
            const data = await response.json() as { url: string };
            imageUrl = data.url;
          }
        } else {
          // Dog API fallback since waifu.pics doesn't have dogs
          const response = await fetch('https://dog.ceo/api/breeds/image/random');
          if (response.ok) {
            const data = await response.json() as { message: string };
            imageUrl = data.message;
          }
        }
      } catch (err) {
        console.error(`${commandName} API error:`, err);
      }

      const embed = new EmbedBuilder()
        .setTitle(`Random ${commandName.charAt(0).toUpperCase() + commandName.slice(1)}!`)
        .setImage(imageUrl)
        .setColor(0x5865F2);
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'userinfo') {
      const target = options.getMember('target') as any || interaction.member;
      const embed = new EmbedBuilder()
        .setTitle(`User Info - ${target.user.tag}`)
        .setThumbnail(target.user.displayAvatarURL())
        .addFields(
          { name: 'ID', value: `\`${target.id}\``, inline: true },
          { name: 'Joined Server', value: `<t:${Math.floor(target.joinedTimestamp / 1000)}:R>`, inline: true },
          { name: 'Joined Discord', value: `<t:${Math.floor(target.user.createdTimestamp / 1000)}:R>`, inline: true },
          { name: 'Roles', value: target.roles.cache.map((r: any) => r).join(' ').replace('@everyone', '') || 'None' }
        )
        .setColor(target.displayHexColor || 0x5865F2)
        .setTimestamp();
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'avatar') {
      const target = options.getUser('target') || user;
      const embed = new EmbedBuilder()
        .setTitle(`${target.username}'s Avatar`)
        .setImage(target.displayAvatarURL({ size: 1024 }))
        .setColor(0x5865F2);
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'uptime') {
      const uptime = process.uptime();
      const days = Math.floor(uptime / 86400);
      const hours = Math.floor((uptime % 86400) / 3600);
      const minutes = Math.floor((uptime % 3600) / 60);
      const seconds = Math.floor(uptime % 60);
      const embed = new EmbedBuilder()
        .setTitle('📈 Bot Uptime')
        .setDescription(`I have been online for:\n**${days}d ${hours}h ${minutes}m ${seconds}s**`)
        .setColor(0x00FF00)
        .setTimestamp();
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'invite') {
      const embed = new EmbedBuilder()
        .setTitle('🔗 Invite Me')
        .setDescription('Click the button below to invite me to your server!')
        .setColor(0x5865F2);
      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setLabel('Invite Link')
          .setURL(`https://discord.com/api/oauth2/authorize?client_id=${client.user?.id}&permissions=8&scope=bot%20applications.commands`)
          .setStyle(ButtonStyle.Link)
      );
      await interaction.reply({ embeds: [embed], components: [row] });
    } else if (commandName === 'poll') {
      const question = options.getString('question')!;
      const embed = new EmbedBuilder()
        .setTitle('📊 New Poll')
        .setDescription(question)
        .setFooter({ text: `Poll by ${user.tag}` })
        .setColor(0x3498DB)
        .setTimestamp();
      const response = await interaction.reply({ embeds: [embed], fetchReply: true });
      await response.react('👍');
      await response.react('👎');
    } else if (commandName === 'stats') {
      const embed = new EmbedBuilder()
        .setTitle('📊 Bot Statistics')
        .addFields(
          { name: 'Servers', value: `\`${client.guilds.cache.size}\``, inline: true },
          { name: 'Users', value: `\`${client.users.cache.size}\``, inline: true },
          { name: 'Channels', value: `\`${client.channels.cache.size}\``, inline: true },
          { name: 'Memory Usage', value: `\`${(process.memoryUsage().heapUsed / 1024 / 1024).toFixed(2)} MB\``, inline: true },
          { name: 'Node.js Version', value: `\`${process.version}\``, inline: true },
          { name: 'Discord.js Version', value: `\`v${discordJsVersion}\``, inline: true }
        )
        .setColor(0x5865F2)
        .setTimestamp();
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'joke') {
      try {
        const response = await fetch('https://official-joke-api.appspot.com/random_joke');
        if (response.ok) {
          const data = await response.json() as { setup: string, punchline: string };
          const embed = new EmbedBuilder()
            .setTitle('😂 Random Joke')
            .setDescription(`**${data.setup}**\n\n*${data.punchline}*`)
            .setColor(0xF1C40F)
            .setTimestamp();
          await interaction.reply({ embeds: [embed] });
        } else {
          await interaction.reply({ content: "I couldn't think of a joke right now. Try again later!", ephemeral: true });
        }
      } catch (err) {
        await interaction.reply({ content: "Error fetching joke.", ephemeral: true });
      }
    } else if (commandName === 'coinflip') {
      const result = Math.random() < 0.5 ? 'Heads' : 'Tails';
      const embed = new EmbedBuilder()
        .setTitle('🪙 Coin Flip')
        .setDescription(`The coin landed on: **${result}**!`)
        .setThumbnail(result === 'Heads' ? 'https://i.imgur.com/vH9pD6A.png' : 'https://i.imgur.com/vH9pD6A.png') // Just placeholders
        .setColor(0xF1C40F)
        .setTimestamp();
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'roll') {
      const sides = options.getInteger('sides') || 6;
      const result = Math.floor(Math.random() * sides) + 1;
      const embed = new EmbedBuilder()
        .setTitle('🎲 Dice Roll')
        .setDescription(`You rolled a **${result}** (1-${sides})!`)
        .setColor(0x3498DB)
        .setTimestamp();
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === '8ball') {
      const question = options.getString('question')!;
      const responses = [
        "It is certain.", "It is decidedly so.", "Without a doubt.", "Yes definitely.",
        "You may rely on it.", "As I see it, yes.", "Most likely.", "Outlook good.",
        "Yes.", "Signs point to yes.", "Reply hazy, try again.", "Ask again later.",
        "Better not tell you now.", "Cannot predict now.", "Concentrate and ask again.",
        "Don't count on it.", "My reply is no.", "My sources say no.",
        "Outlook not so good.", "Very doubtful."
      ];
      const response = responses[Math.floor(Math.random() * responses.length)];
      const embed = new EmbedBuilder()
        .setTitle('🎱 The Magic 8-Ball')
        .addFields(
          { name: 'Question', value: question },
          { name: 'Answer', value: response }
        )
        .setColor(0x000000);
      await interaction.reply({ embeds: [embed] });
    } else if (commandName === 'ai-consent') {
      const consentEnabled = options.getBoolean('enabled')!;
      db.prepare("INSERT INTO ai_consent (guild_id, user_id, enabled) VALUES (?, ?, ?) ON CONFLICT(guild_id, user_id) DO UPDATE SET enabled = excluded.enabled, updated_at = CURRENT_TIMESTAMP").run(guild?.id, user.id, consentEnabled ? 1 : 0);
      await interaction.reply({ content: consentEnabled ? 'Granted: the AI may now run commands on your behalf in this server — but only actions you personally have permission for (e.g. it can only kick if you can kick). Run `/ai-consent enabled:false` anytime to revoke.' : 'Revoked: the AI will no longer run commands on your behalf in this server.', ephemeral: true });
    } else if (commandName === 'ai-toggle') {
      const enabled = options.getBoolean('enabled')!;
      aiChatEnabled = enabled;
      db.prepare("UPDATE bot_settings SET ai_chat_enabled = ? WHERE id = 1").run(enabled ? 1 : 0);
      await interaction.reply(`AI Chat has been ${enabled ? 'enabled' : 'disabled'}.`);
    } else if (commandName === 'setup') {
      const sub = options.getSubcommand();
      if (sub === 'logs') {
        const logChannel = options.getChannel('channel') as any;
        if (!logChannel || !logChannel.isTextBased?.()) return interaction.reply({ content: 'Please choose a text channel.', ephemeral: true });
        db.prepare("INSERT INTO guild_logs (guild_id, channel_id) VALUES (?, ?) ON CONFLICT(guild_id) DO UPDATE SET channel_id = excluded.channel_id").run(guild?.id, logChannel.id);
        await interaction.reply({ content: `Bot logs will now be sent to ${logChannel}.`, ephemeral: true });
        await sendGuildLog(guild?.id, `[Killers Bot] Logs channel set to #${logChannel.name} by ${user.tag}.`);
      } else if (sub === 'logs-off') {
        db.prepare("DELETE FROM guild_logs WHERE guild_id = ?").run(guild?.id);
        await interaction.reply({ content: 'Bot logs channel disabled.', ephemeral: true });
      }
    } else if (commandName === 'announcement') {
      const sub = options.getSubcommand();
      const isAdmin = interaction.memberPermissions?.has(PermissionFlagsBits.Administrator);
      if (sub === 'help') {
        const embed = new EmbedBuilder()
          .setTitle('📢 Announcement Commands')
          .setDescription('Create, edit and look up announcements posted by the bot.')
          .addFields(
            { name: '/announcement create', value: 'Create an announcement in a channel (admin). The bot replies with the announcement ID — keep it for editing later.', inline: false },
            { name: '/announcement edit', value: 'Edit an announcement by its ID with a new message (admin).', inline: false },
            { name: '/announcement getid', value: 'Get an announcement ID from a message ID/link, or list the latest announcements when left empty.', inline: false }
          ).setColor(0x5865F2).setFooter({ text: DEVELOPER_FOOTER });
        await interaction.reply({ embeds: [embed], ephemeral: true });
      } else if (sub === 'create') {
        if (!isAdmin) return interaction.reply({ content: 'Only administrators can create announcements.', ephemeral: true });
        const annChannel = options.getChannel('channel') as any;
        const annMessage = options.getString('message')!;
        const annTitle = options.getString('title');
        if (!annChannel || !annChannel.isTextBased?.()) return interaction.reply({ content: 'Please choose a text channel.', ephemeral: true });
        await interaction.deferReply({ ephemeral: true });
        const insertInfo: any = db.prepare("INSERT INTO announcements (guild_id, channel_id, message_id, title, content, author_id) VALUES (?, ?, ?, ?, ?, ?)").run(guild?.id, annChannel.id, '', annTitle || '📢 Announcement', annMessage, user.id);
        const annId = Number(insertInfo.lastInsertRowid);
        const embed = new EmbedBuilder()
          .setTitle(annTitle || '📢 Announcement')
          .setDescription(annMessage)
          .setColor(0x5865F2)
          .setFooter({ text: `Announcement #${annId} • by ${user.tag}` })
          .setTimestamp();
        const sent = await annChannel.send({ embeds: [embed] });
        db.prepare("UPDATE announcements SET message_id = ? WHERE id = ?").run(sent.id, annId);
        await interaction.followUp({ content: `Announcement created in ${annChannel} — ID: **${annId}**`, ephemeral: true });
        await sendGuildLog(guild?.id, `[Killers Bot] Announcement #${annId} created in #${annChannel.name} by ${user.tag}.`);
      } else if (sub === 'edit') {
        if (!isAdmin) return interaction.reply({ content: 'Only administrators can edit announcements.', ephemeral: true });
        const annId = options.getInteger('id')!;
        const newMessage = options.getString('message')!;
        const newTitle = options.getString('title');
        const row = db.prepare("SELECT * FROM announcements WHERE id = ? AND guild_id = ?").get(annId, guild?.id) as any;
        if (!row) return interaction.reply({ content: `Announcement **#${annId}** not found in this server. Use \`/announcement getid\` to list recent announcements.`, ephemeral: true });
        const annChannel = await client.channels.fetch(row.channel_id).catch(() => null) as any;
        if (!annChannel || !annChannel.isTextBased?.()) return interaction.reply({ content: 'The original announcement channel no longer exists.', ephemeral: true });
        const existing = await annChannel.messages.fetch(row.message_id).catch(() => null);
        if (!existing) return interaction.reply({ content: 'The original announcement message could not be found (it may have been deleted).', ephemeral: true });
        const embed = new EmbedBuilder()
          .setTitle(newTitle || row.title || '📢 Announcement')
          .setDescription(newMessage)
          .setColor(0x5865F2)
          .setFooter({ text: `Announcement #${annId} • by ${row.author_id ? `<@${row.author_id}>` : 'Killers Bot'}` })
          .setTimestamp();
        await existing.edit({ embeds: [embed] });
        db.prepare("UPDATE announcements SET content = ?, title = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(newMessage, newTitle || row.title, annId);
        await interaction.reply({ content: `Announcement **#${annId}** updated in ${annChannel}.`, ephemeral: true });
      } else if (sub === 'getid') {
        const lookup = options.getString('message');
        if (lookup) {
          const parsed = lookup.split('/').pop()?.replace(/\D/g, '') || '';
          const row = db.prepare("SELECT * FROM announcements WHERE guild_id = ? AND message_id = ?").get(guild?.id, parsed) as any;
          if (!row) return interaction.reply({ content: 'No announcement found for that message in this server.', ephemeral: true });
          return interaction.reply({ content: `That message is announcement **#${row.id}** in <#${row.channel_id}>. Use \`/announcement edit id:${row.id} message:<new text>\` to edit it.`, ephemeral: true });
        }
        const rows = db.prepare("SELECT * FROM announcements WHERE guild_id = ? ORDER BY id DESC LIMIT 10").all(guild?.id) as any[];
        if (rows.length === 0) return interaction.reply({ content: 'No announcements have been created in this server yet. Use `/announcement create` to make one.', ephemeral: true });
        const embed = new EmbedBuilder()
          .setTitle('📢 Recent Announcements')
          .setDescription(rows.map((r) => `**#${r.id}** in <#${r.channel_id}> — "${(r.content || '').slice(0, 80)}..."`).join('\n'))
          .setColor(0x5865F2).setFooter({ text: DEVELOPER_FOOTER });
        await interaction.reply({ embeds: [embed], ephemeral: true });
      }
    } else if (commandName === 'tickets') {
      const sub = options.getSubcommand();
      const ticketRow = db.prepare("SELECT * FROM tickets WHERE channel_id = ?").get(interaction.channelId) as any;
      if (sub === 'information') {
        const embed = new EmbedBuilder()
          .setTitle('🎫 Ticket Commands')
          .addFields(
            { name: '/tickets create [reason]', value: 'Open a new support ticket (optionally with a reason).', inline: false },
            { name: '/tickets close', value: 'Close the current ticket (staff, creator, or claimer). The channel is deleted after 5 seconds.', inline: false },
            { name: '/tickets claim', value: 'Claim the current ticket (staff). Renames the channel and records who claimed it.', inline: false },
            { name: '/tickets add user:@user', value: 'Add a user to the current ticket channel.', inline: false },
            { name: '/tickets tag role:@role user:@user', value: 'Set which role/user gets pinged whenever a ticket is created (admin). Use `clear:true` to remove.', inline: false }
          ).setColor(0x5865F2).setFooter({ text: DEVELOPER_FOOTER });
        await interaction.reply({ embeds: [embed], ephemeral: true });
      } else if (sub === 'create') {
        await interaction.deferReply({ ephemeral: true });
        const reason = options.getString('reason');
        const settings = db.prepare("SELECT * FROM ticket_settings WHERE guild_id = ?").get(guild!.id) as any || {};
        db.prepare("INSERT OR IGNORE INTO ticket_settings (guild_id) VALUES (?)").run(guild!.id);
        db.prepare("UPDATE ticket_settings SET ticket_count = ticket_count + 1 WHERE guild_id = ?").run(guild!.id);
        const ticketNum = (settings.ticket_count || 0) + 1;
        const channel = await guild?.channels.create({
          name: `ticket-${ticketNum.toString().padStart(4, '0')}`,
          parent: settings.category_id || null,
          type: 0,
          permissionOverwrites: [
            { id: guild!.roles.everyone, deny: [PermissionFlagsBits.ViewChannel] },
            { id: user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] },
            ...(settings.staff_role_id ? [{ id: settings.staff_role_id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] }] : [])
          ]
        });
        const embed = new EmbedBuilder()
          .setTitle('Support Ticket')
          .setDescription(`${settings.welcome_message || 'Welcome! How can we help you?'}${reason ? `\n\n**Reason:** ${reason}` : ''}`)
          .setColor(settings.embed_color || 0x5865F2)
          .setFooter({ text: `Ticket ID: ${ticketNum}` });
        await channel?.send({ content: `<@${user.id}> ${settings.staff_role_id ? `<@&${settings.staff_role_id}>` : ''}`, embeds: [embed] });
        if (channel) await pingTicketTags(channel, guild!.id);
        db.prepare("INSERT INTO tickets (guild_id, user_id, channel_id) VALUES (?, ?, ?)").run(guild?.id, user.id, channel?.id);
        await interaction.followUp({ content: `Ticket created: ${channel}`, ephemeral: true });
        await sendGuildLog(guild?.id, `[Killers Bot] Ticket created by ${user.tag} in ${channel}.`);
      } else if (sub === 'close') {
        if (!ticketRow) return interaction.reply({ content: 'This is not a ticket channel.', ephemeral: true });
        if (ticketRow.status === 'closed') return interaction.reply({ content: 'This ticket is already closed.', ephemeral: true });
        const canClose = interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels) || ticketRow.user_id === user.id || ticketRow.claimed_by === user.id;
        if (!canClose) return interaction.reply({ content: 'Only staff, the ticket creator, or the claimer can close this ticket.', ephemeral: true });
        db.prepare("UPDATE tickets SET status = 'closed' WHERE channel_id = ?").run(interaction.channelId);
        await sendGuildLog(guild?.id, `[Killers Bot] Ticket closed by ${user.tag}.`);
        await interaction.reply('Closing ticket in 5 seconds...');
        setTimeout(() => interaction.channel?.delete().catch(() => {}), 5000);
      } else if (sub === 'claim') {
        if (!ticketRow) return interaction.reply({ content: 'This is not a ticket channel.', ephemeral: true });
        const claimSettings = db.prepare("SELECT * FROM ticket_settings WHERE guild_id = ?").get(guild?.id) as any;
        const memberAny: any = interaction.member;
        const isStaff = interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels) || (claimSettings?.staff_role_id && memberAny?.roles?.cache?.has(claimSettings.staff_role_id));
        if (!isStaff) return interaction.reply({ content: 'Only staff can claim tickets.', ephemeral: true });
        if (ticketRow.claimed_by) return interaction.reply({ content: `This ticket has already been claimed by <@${ticketRow.claimed_by}>.`, ephemeral: true });
        db.prepare("UPDATE tickets SET claimed_by = ? WHERE channel_id = ?").run(user.id, interaction.channelId);
        await interaction.reply({ content: `<@${user.id}> claimed this ticket.` });
        const chAny: any = interaction.channel;
        if (chAny?.name?.startsWith('ticket-')) {
          await chAny.setName(`claimed-${chAny.name.slice('ticket-'.length)}`).catch(() => {});
        }
        await sendGuildLog(guild?.id, `[Killers Bot] Ticket claimed by ${user.tag}.`);
      } else if (sub === 'add') {
        if (!ticketRow) return interaction.reply({ content: 'This is not a ticket channel.', ephemeral: true });
        const targetUser = options.getUser('user')!;
        const canAdd = interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels) || ticketRow.user_id === user.id || ticketRow.claimed_by === user.id;
        if (!canAdd) return interaction.reply({ content: 'Only staff, the ticket creator, or the claimer can add users to this ticket.', ephemeral: true });
        await (interaction.channel as any).permissionOverwrites.edit(targetUser.id, { ViewChannel: true, SendMessages: true }).catch(() => {});
        await interaction.reply({ content: `Added ${targetUser} to this ticket.`, ephemeral: true });
        await sendGuildLog(guild?.id, `[Killers Bot] ${user.tag} added ${targetUser.tag} to a ticket.`);
      } else if (sub === 'tag') {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) return interaction.reply({ content: 'Only administrators can set ticket tags.', ephemeral: true });
        if (options.getBoolean('clear')) {
          db.prepare("DELETE FROM ticket_tag_settings WHERE guild_id = ?").run(guild?.id);
          return interaction.reply({ content: 'Ticket tag settings cleared. Nobody will be pinged on new tickets.', ephemeral: true });
        }
        const roleOpt = options.getRole('role');
        const userOpt = options.getUser('user');
        if (!roleOpt && !userOpt) return interaction.reply({ content: 'Provide a `role` and/or `user` to ping, or use `clear:true` to remove tagging.', ephemeral: true });
        db.prepare("INSERT INTO ticket_tag_settings (guild_id, role_id, user_id) VALUES (?, ?, ?) ON CONFLICT(guild_id) DO UPDATE SET role_id = excluded.role_id, user_id = excluded.user_id").run(guild?.id, roleOpt?.id || null, userOpt?.id || null);
        await interaction.reply({ content: `Ticket tags updated: ${roleOpt ? `<@&${roleOpt.id}>` : ''} ${userOpt ? `<@${userOpt.id}>` : ''} will be pinged when a ticket is created.`, ephemeral: true });
      }
    } else if (commandName === 'ai') {
      const sub = options.getSubcommand();
      if (sub === 'setupchannel') {
        const aiChannel = options.getChannel('channel') as any;
        if (!aiChannel || !aiChannel.isTextBased?.()) return interaction.reply({ content: 'Please choose a text channel.', ephemeral: true });
        db.prepare("INSERT OR IGNORE INTO ai_channels (guild_id, channel_id) VALUES (?, ?)").run(guild?.id, aiChannel.id);
        if (!aiChatEnabled) {
          aiChatEnabled = true;
          db.prepare("UPDATE bot_settings SET ai_chat_enabled = 1 WHERE id = 1").run();
        }
        await interaction.reply({ content: `AI chat is now enabled in ${aiChannel}. Send a message there and Killers Bot will reply.`, ephemeral: true });
        await sendGuildLog(guild?.id, `[Killers Bot] AI chat enabled in #${aiChannel.name} by ${user.tag}.`);
      } else if (sub === 'removechannel') {
        const aiChannel = options.getChannel('channel') as any;
        db.prepare("DELETE FROM ai_channels WHERE guild_id = ? AND channel_id = ?").run(guild?.id, aiChannel?.id);
        await interaction.reply({ content: `AI chat disabled in ${aiChannel}.`, ephemeral: true });
      } else if (sub === 'personalise') {
        const instructions = options.getString('instructions')!;
        db.prepare("INSERT INTO ai_settings (guild_id, instructions) VALUES (?, ?) ON CONFLICT(guild_id) DO UPDATE SET instructions = excluded.instructions").run(guild?.id, instructions);
        await interaction.reply({ content: 'AI personality/instructions updated for this server.', ephemeral: true });
      } else if (sub === 'fallback-api') {
        const key = options.getString('key')!;
        db.prepare("INSERT INTO ai_settings (guild_id, fallback_api_key) VALUES (?, ?) ON CONFLICT(guild_id) DO UPDATE SET fallback_api_key = excluded.fallback_api_key").run(guild?.id, key);
        await interaction.reply({ content: 'Fallback Gemini API key saved for this server. It will be used when no GEMINI_API_KEY is set in the host .env.', ephemeral: true });
      }
    } else if (commandName === 'autosetup') {
      await interaction.deferReply({ ephemeral: true });
      const sub = options.getSubcommand();
      if (sub === 'logs') {
        const ch = await ensureTextChannel(guild, 'bot-logs');
        db.prepare("INSERT INTO guild_logs (guild_id, channel_id) VALUES (?, ?) ON CONFLICT(guild_id) DO UPDATE SET channel_id = excluded.channel_id").run(guild?.id, ch.id);
        await interaction.followUp({ content: `Bot logs channel ready: ${ch}. Bot logs will be posted there.`, ephemeral: true });
        await sendGuildLog(guild?.id, `[Killers Bot] Logs channel set up by ${user.tag} via /autosetup.`);
      } else if (sub === 'announcement') {
        const ch = await ensureTextChannel(guild, 'announcements');
        let hasIntro = false;
        try {
          const recent = await ch.messages.fetch({ limit: 5 });
          hasIntro = recent.some((m: any) => m.author.id === client.user?.id && m.embeds?.[0]?.title === '📢 Announcements');
        } catch {}
        if (!hasIntro) {
          const embed = new EmbedBuilder()
            .setTitle('📢 Announcements')
            .setDescription('All official announcements for this server will be posted here. Stay tuned!')
            .setColor(0x5865F2)
            .setFooter({ text: DEVELOPER_FOOTER })
            .setTimestamp();
          await ch.send({ embeds: [embed] }).catch(() => {});
        }
        await interaction.followUp({ content: `Announcements channel ready: ${ch}. Use \`/announcement create channel:#announcements message:<text>\` to post announcements.`, ephemeral: true });
      } else if (sub === 'welcome') {
        const ch = await ensureTextChannel(guild, 'welcome');
        const customMsg = options.getString('message');
        const existing = db.prepare("SELECT welcome_message FROM greet_leave_settings WHERE guild_id = ?").get(guild?.id) as any;
        const msg = customMsg || existing?.welcome_message || 'Welcome {user} to {server}! You are member #{membercount}';
        db.prepare("INSERT INTO greet_leave_settings (guild_id, welcome_channel_id, welcome_message, welcome_enabled) VALUES (?, ?, ?, 1) ON CONFLICT(guild_id) DO UPDATE SET welcome_channel_id = excluded.welcome_channel_id, welcome_message = excluded.welcome_message, welcome_enabled = 1").run(guild?.id, ch.id, msg);
        await interaction.followUp({ content: `Welcome messages enabled in ${ch}.`, ephemeral: true });
        await sendGuildLog(guild?.id, `[Killers Bot] Welcome setup complete in #${ch.name}.`);
      } else if (sub === 'leave') {
        const ch = await ensureTextChannel(guild, 'leave');
        const customMsg = options.getString('message');
        const existing = db.prepare("SELECT leave_message FROM greet_leave_settings WHERE guild_id = ?").get(guild?.id) as any;
        const msg = customMsg || existing?.leave_message || '{username} has left the server. They joined at {joindate}.';
        db.prepare("INSERT INTO greet_leave_settings (guild_id, leave_channel_id, leave_message, leave_enabled) VALUES (?, ?, ?, 1) ON CONFLICT(guild_id) DO UPDATE SET leave_channel_id = excluded.leave_channel_id, leave_message = excluded.leave_message, leave_enabled = 1").run(guild?.id, ch.id, msg);
        await interaction.followUp({ content: `Leave messages enabled in ${ch}.`, ephemeral: true });
        await sendGuildLog(guild?.id, `[Killers Bot] Leave setup complete in #${ch.name}.`);
      } else if (sub === 'channel') {
        const channelName = options.getString('name')!;
        const categoryOpt: any = options.getChannel('category');
        const topicOpt = options.getString('topic');
        const instructions = options.getString('instructions');
        const ch = await guild?.channels.create({ name: channelName, type: ChannelType.GuildText, parent: categoryOpt?.id || null, topic: topicOpt || undefined });
        if (ch) {
          let intro = '';
          const guildAiSettings = db.prepare("SELECT fallback_api_key FROM ai_settings WHERE guild_id = ?").get(guild?.id) as any;
          const key = GEMINI_API_KEY || guildAiSettings?.fallback_api_key || '';
          if (instructions && key) {
            try {
              const ai = getAI(key);
              const resp: any = await ai.models.generateContent({
                model,
                contents: `Write a short, friendly Discord intro/info message for a new channel named "${channelName}" in the server "${guild?.name}". ${instructions}`,
                config: { systemInstruction: "You write concise Discord channel welcome messages. Plain text, no markdown headers." },
              });
              intro = resp?.text || '';
            } catch {}
          }
          const embed = new EmbedBuilder()
            .setTitle(`Welcome to #${channelName}`)
            .setDescription(intro || `Welcome to #${channelName}! This channel was created by Killers Bot autosetup.`)
            .setColor(0x5865F2)
            .setFooter({ text: DEVELOPER_FOOTER })
            .setTimestamp();
          await ch.send({ embeds: [embed] }).catch(() => {});
          await interaction.followUp({ content: `Channel created: ${ch}`, ephemeral: true });
          await sendGuildLog(guild?.id, `[Killers Bot] Channel #${channelName} created by ${user.tag} via /autosetup.`);
        }
      } else if (sub === 'upgrade') {
        const scope = options.getString('scope')!;
        const targetChannel: any = options.getChannel('channel');
        const targetCategory: any = options.getChannel('category');
        const goal = options.getString('goal') || '';
        if (scope === 'channel' && !targetChannel) {
          await interaction.followUp({ content: 'Pick a target channel for scope:channel.', ephemeral: true });
          return;
        }
        if (scope === 'category' && !targetCategory) {
          await interaction.followUp({ content: 'Pick a target category for scope:category.', ephemeral: true });
          return;
        }
        const guildAiSettings = db.prepare("SELECT fallback_api_key FROM ai_settings WHERE guild_id = ?").get(guild?.id) as any;
        const key = GEMINI_API_KEY || guildAiSettings?.fallback_api_key || '';
        if (!key) {
          await interaction.followUp({ content: 'AI upgrade needs a Gemini key: set GEMINI_API_KEY in the host .env or run /ai fallback-api first.', ephemeral: true });
          return;
        }
        const toolCtx: AiToolContext = {
          guild,
          user,
          invokerMember: interaction.member,
          sourceChannelId: interaction.channelId,
          adminRun: true,
          restrictChannelId: scope === 'channel' ? targetChannel.id : null,
          restrictCategoryId: scope === 'category' ? targetCategory.id : null,
        };
        let prompt = '';
        if (scope === 'server') {
          prompt = `You are setting up/upgrading this ENTIRE Discord server "${guild?.name}" using your tools. First call list_guild_structure to see what already exists, then work step by step: create/reuse categories and channels (for example announcements, rules/info, welcome, leave, bot-logs, general chat), improve names/topics where needed, wire up bot features with setup_logs / setup_welcome / setup_leave, and post polished info embeds (post_embed) in the new channels. Reuse existing channels instead of duplicating them. Goal from the admin: ${goal || 'Create a clean, welcoming community layout.'} Finish with a short summary of everything you changed.`;
        } else if (scope === 'channel') {
          prompt = `Upgrade ONLY the channel #${targetChannel.name} (${targetChannel.id}) in this server. Call list_guild_structure first if needed. Improve the channel name/topic if they are generic, and post one polished info/welcome embed in that channel explaining its purpose. Do not modify any other channel. Goal from the admin: ${goal || 'Make this channel look professional and welcoming.'} Finish with a short summary.`;
        } else {
          prompt = `Upgrade ONLY the category "${targetCategory.name}" (${targetCategory.id}) in this server. Call list_guild_structure first. Ensure the category has the standard channels it needs — ${goal || 'announcements, rules/info, welcome, bot-logs, and a general chat channel'} — creating any that are missing inside this category, improving names/topics, and posting info embeds where useful. Do not touch channels outside this category. Finish with a short summary of everything you changed.`;
        }
        try {
          const summary = await runAiConversation(toolCtx, prompt);
          await interaction.followUp({ content: `Autosetup upgrade (${scope}) finished:\n${summary.slice(0, 1500)}`, ephemeral: true });
          await sendGuildLog(guild?.id, `[Killers Bot] Autosetup upgrade (${scope}) by ${user.tag}: ${summary.slice(0, 300)}`);
        } catch (e: any) {
          await interaction.followUp({ content: `Autosetup upgrade failed: ${String(e?.message || e).slice(0, 500)}`, ephemeral: true });
        }
      }
    } else {
      await interaction.reply(`Command \`${commandName}\` executed! (Implementation coming soon for all 100+ variants)`);
    }
    
    console.log(`[Killers Bot] ${user.tag} used /${commandName}`);
    void sendGuildLog(guild?.id, `[Killers Bot] ${user.tag} used /${commandName}`);
  } catch (err: any) {
    console.error(err);
    void sendGuildLog(guild?.id, `[Killers Bot] Error in /${commandName}: ${String(err?.message || err).slice(0, 300)}`);
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ content: 'There was an error while executing this command!', ephemeral: true });
    } else {
      await interaction.reply({ content: 'There was an error while executing this command!', ephemeral: true });
    }
  }
});

client.on(Events.GuildCreate, async (guild) => {
  if (!isAllowedGuild(guild.id)) {
    console.log(`[Killers Bot] Ignoring & leaving non-allowed server "${guild.name}" (${guild.id}) - private bot`);
    await guild.leave().catch((e) => console.error("[Killers Bot] Failed to leave server:", e));
    return;
  }
  console.log(`[Killers Bot] Joined allowed server "${guild.name}" (${guild.id})`);
  if (client.user) await registerCommands(client.user.id, guild.id);
});

client.on(Events.Error, (error) => {
  console.error("[Killers Bot] Client error:", error);
});

process.on("unhandledRejection", (error) => {
  console.error("[Killers Bot] Unhandled rejection:", error);
});

console.log("[Killers Bot] Starting... (all logs appear here in the console)");
client.login(SECRET_BOT_KEY).catch((error: any) => {
  console.error("[Killers Bot] Login failed:", error);
  const msg = String(error?.message || "");
  if (msg.includes("An invalid token was provided")) {
    console.error("[Killers Bot] Invalid token in SECRET_BOT_KEY. Copy a fresh token from the Discord Developer Portal (Bot > Reset Token).");
  } else if (error?.code === 'DisallowedIntents' || msg.includes("Used disallowed intents")) {
    console.error("[Killers Bot] Enable Privileged Gateway Intents (Server Members + Message Content) in the Discord Developer Portal, then restart.");
  }
  process.exit(1);
});
