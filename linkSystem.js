// Stumble Shadow - Discord-Verknuepfung + Namenswechsel
// Wird von bot.js geladen:  require('./linkSystem').init(client, () => usersCollection);
//
// Ablauf
//  1) Kanal "Link":        Button "Link account" -> Fenster (Modal) mit Ingame-Name
//                          -> Bot nennt einen Skin, den man gerade NICHT traegt (Mr. / Ms. Stumble)
//                          -> Spieler wechselt ingame den Skin -> Button "Confirm" -> verknuepft
//  2) Kanal "Name change": Button "Change name" -> Fenster mit altem + neuem Namen -> Name wird geaendert
//
// Umgebungsvariablen (Render):
//   DISCORD_TOKEN, mongoUri               (hast du schon)
//   LINK_CHANNEL_ID, NAMECHANGE_CHANNEL_ID  (optional: Kanal-IDs; der Bot postet die Buttons dort selbst)
//   oder als Admin im gewuenschten Kanal:  /setup-link  und  /setup-namechange
//   NAME_COOLDOWN_MINUTES (optional, Standard 60)

const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle, PermissionsBitField,
} = require('discord.js');

let shared = {};
try { shared = require('./shared.json'); } catch (_) { /* optional */ }

const ID = {
  linkStart: 'shadow_link_start',
  linkModal: 'shadow_link_modal',
  linkConfirm: 'shadow_link_confirm',
  nameStart: 'shadow_name_start',
  nameModal: 'shadow_name_modal',
};
const EPHEMERAL = 64;
const COLOR = 0x5865f2;
const PENDING_MS = 10 * 60 * 1000;
const pending = new Map(); // discordUserId -> { stumbleId, skinId, skinName, expires }

// ---------- Hilfsfunktionen ----------
const stripTags = (s) => String(s || '').replace(/<[^>]*>/g, '');
const normalize = (s) => stripTags(s).replace(/[#\s]/g, '').toLowerCase();
const escapeRe = (c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Regex, die Rich-Text-Tags, '#' und Leerzeichen zwischen den Zeichen erlaubt
function nameRegex(input) {
  const chars = Array.from(normalize(input));
  if (!chars.length) return null;
  const gap = '(?:<[^>]*>|[#\\s])*';
  return '^' + gap + chars.map(escapeRe).join(gap) + gap + '$';
}

async function findUsersByName(users, input) {
  const re = nameRegex(input);
  if (!re) return [];
  const found = await users.find({ username: { $regex: re, $options: 'i' } }).limit(5).toArray();
  const want = normalize(input);
  return found.filter((u) => normalize(u.username) === want);
}

function challengeSkins() {
  const list = Array.isArray(shared.Skins_v4) ? shared.Skins_v4 : [];
  const picks = [];
  const mr = list.find((s) => s.SkinID === 'SKIN1');
  const ms = list.find((s) => /^ms\.?\s*stumble/i.test(s.FriendlyName || ''));
  if (mr) picks.push({ id: mr.SkinID, name: mr.FriendlyName || 'Mr. Stumble' });
  if (ms) picks.push({ id: ms.SkinID, name: ms.FriendlyName || 'Ms. Stumble' });
  if (picks.length < 2) {
    for (const s of list) {
      if (picks.length >= 2) break;
      if (s.Rarity === 'COMMON' && !picks.some((p) => p.id === s.SkinID)) picks.push({ id: s.SkinID, name: s.FriendlyName || s.SkinID });
    }
  }
  return picks.length ? picks : [{ id: 'SKIN1', name: 'Mr. Stumble' }];
}

// Das Backend speichert den getragenen Skin je nach Anfrage an verschiedenen Stellen
const equippedSkins = (u) => [
  u.equippedCosmetics && u.equippedCosmetics.skin,
  u.equippedCosmetics && u.equippedCosmetics.Skin,
  u.userProfile && u.userProfile.skin,
].filter(Boolean);
const shownName = (u) => stripTags(u.username);

function row(...buttons) { return new ActionRowBuilder().addComponents(...buttons); }
const reply = (i, content) => i.reply({ content, flags: EPHEMERAL });

// ---------- Panels ----------
function linkPanel() {
  return {
    embeds: [new EmbedBuilder().setColor(COLOR).setTitle('🔗 Link your account')
      .setDescription('Connect your in-game account with Discord.\n\n1. Press **Link account** and enter your in-game name\n2. Switch to the skin the bot tells you\n3. Press **Confirm**')],
    components: [row(new ButtonBuilder().setCustomId(ID.linkStart).setLabel('Link account').setStyle(ButtonStyle.Primary))],
  };
}
function namePanel() {
  return {
    embeds: [new EmbedBuilder().setColor(COLOR).setTitle('✏️ Change your name')
      .setDescription('Name changing is not supported on mobile, so it works here.\nYour account has to be linked first (see the link channel).\n\nPress **Change name**, enter your current name and the new one.')],
    components: [row(new ButtonBuilder().setCustomId(ID.nameStart).setLabel('Change name').setStyle(ButtonStyle.Success))],
  };
}

async function ensurePanel(client, channelId, buttonId, makePayload) {
  if (!channelId) return;
  const ch = await client.channels.fetch(channelId).catch(() => null);
  if (!ch || !ch.isTextBased()) { console.log(`[linkSystem] Kanal ${channelId} nicht gefunden`); return; }
  const recent = await ch.messages.fetch({ limit: 30 }).catch(() => null);
  const exists = recent && recent.some((m) => m.author.id === client.user.id &&
    m.components.some((r) => r.components.some((c) => c.customId === buttonId)));
  if (!exists) await ch.send(makePayload()).catch((e) => console.error('[linkSystem] senden fehlgeschlagen:', e.message));
}

// ---------- Handler ----------
async function onLinkStart(i) {
  const modal = new ModalBuilder().setCustomId(ID.linkModal).setTitle('Link account').addComponents(
    row(new TextInputBuilder().setCustomId('ingame_name').setLabel('Your in-game name (copy it from the game)')
      .setStyle(TextInputStyle.Short).setMinLength(2).setMaxLength(40).setRequired(true)));
  return i.showModal(modal);
}

async function onLinkModal(i, users) {
  const typed = i.fields.getTextInputValue('ingame_name');
  const matches = await findUsersByName(users, typed);
  if (matches.length === 0) return reply(i, '❌ No player with that name found. Copy the name exactly as shown in the game.');
  if (matches.length > 1) return reply(i, '❌ That name is not unique. Please contact staff.');
  const user = matches[0];
  if (user.discordId && user.discordId !== i.user.id) return reply(i, '❌ This account is already linked to another Discord user.');
  if (user.discordId === i.user.id) return reply(i, '✅ This account is already linked to you.');
  const taken = await users.findOne({ discordId: i.user.id });
  if (taken) return reply(i, `❌ Your Discord account is already linked to **${shownName(taken)}**.`);

  const worn = equippedSkins(user);
  const options = challengeSkins().filter((s) => !worn.includes(s.id));
  const skin = options[Math.floor(Math.random() * options.length)] || challengeSkins()[0];
  pending.set(i.user.id, { stumbleId: user.stumbleId, skinId: skin.id, skinName: skin.name, expires: Date.now() + PENDING_MS });

  return i.reply({
    flags: EPHEMERAL,
    embeds: [new EmbedBuilder().setColor(COLOR).setTitle('Verify it is you')
      .setDescription(`Account found: **${shownName(user)}**\n\nIn the game, go to **Customize** and equip the skin **${skin.name}**.\nThen press **Confirm** (you have 10 minutes).`)],
    components: [row(new ButtonBuilder().setCustomId(ID.linkConfirm).setLabel('Confirm').setStyle(ButtonStyle.Success))],
  });
}

async function onLinkConfirm(i, users) {
  const p = pending.get(i.user.id);
  if (!p || p.expires < Date.now()) { pending.delete(i.user.id); return reply(i, '⌛ Verification expired. Press **Link account** again.'); }
  const user = await users.findOne({ stumbleId: p.stumbleId });
  if (!user) return reply(i, '❌ Account not found anymore.');
  const wornNow = equippedSkins(user);
  if (!wornNow.includes(p.skinId)) {
    return reply(i, `❌ You are not wearing **${p.skinName}** yet.\nEquip it in **Customize**, go back to the lobby, wait a few seconds and press Confirm again.\n(Server currently sees: ${wornNow.length ? [...new Set(wornNow)].join(', ') : 'nothing'})`);
  }
  if (user.discordId && user.discordId !== i.user.id) return reply(i, '❌ This account is already linked to another Discord user.');
  await users.updateOne({ _id: user._id }, { $set: { discordId: i.user.id, discordLinkedAt: new Date() } });
  pending.delete(i.user.id);
  return i.update({ content: `✅ Linked to **${shownName(user)}**. You can change your name in the name-change channel now.`, embeds: [], components: [] });
}

async function onNameStart(i, users) {
  const user = await users.findOne({ discordId: i.user.id });
  if (!user) return reply(i, '❌ Link your account first (see the link channel).');
  const modal = new ModalBuilder().setCustomId(ID.nameModal).setTitle('Change name').addComponents(
    row(new TextInputBuilder().setCustomId('old_name').setLabel('Your current in-game name')
      .setStyle(TextInputStyle.Short).setMinLength(2).setMaxLength(40).setRequired(true)),
    row(new TextInputBuilder().setCustomId('new_name').setLabel('New name (3-16 letters, numbers, _ - . space)')
      .setStyle(TextInputStyle.Short).setMinLength(3).setMaxLength(16).setRequired(true)));
  return i.showModal(modal);
}

async function onNameModal(i, users) {
  const user = await users.findOne({ discordId: i.user.id });
  if (!user) return reply(i, '❌ Link your account first.');
  const oldTyped = i.fields.getTextInputValue('old_name');
  const newName = i.fields.getTextInputValue('new_name').trim();

  if (normalize(oldTyped) !== normalize(user.username)) return reply(i, '❌ The old name does not match your linked account.');
  if (!/^[A-Za-z0-9_\-. ]{3,16}$/.test(newName)) return reply(i, '❌ Invalid name. Use 3-16 letters, numbers, _ - . or spaces.');
  if (/\s{2,}/.test(newName)) return reply(i, '❌ No double spaces please.');
  if (normalize(newName) === normalize(user.username)) return reply(i, '❌ That is already your name.');

  const cooldown = (parseInt(process.env.NAME_COOLDOWN_MINUTES, 10) || 60) * 60 * 1000;
  if (user.lastDiscordNameChange && Date.now() - new Date(user.lastDiscordNameChange).getTime() < cooldown) {
    return reply(i, `⌛ You changed your name recently. Try again later.`);
  }
  const clash = (await findUsersByName(users, newName)).filter((u) => String(u._id) !== String(user._id));
  if (clash.length) return reply(i, '❌ That name is already taken.');

  const oldName = user.username;
  await users.updateOne({ _id: user._id }, { $set: {
    username: newName, 'userProfile.userName': newName, lastDiscordNameChange: new Date(),
  } });
  console.log(`[linkSystem] ${i.user.tag}: "${stripTags(oldName)}" -> "${newName}"`);
  return reply(i, `✅ Your name is now **${newName}**. Restart the game to see it.`);
}

// ---------- Start ----------
function init(client, getUsers) {
  let started = false;
  const start = async () => {
    if (started) return; started = true;
    await ensurePanel(client, process.env.LINK_CHANNEL_ID, ID.linkStart, linkPanel);
    await ensurePanel(client, process.env.NAMECHANGE_CHANNEL_ID, ID.nameStart, namePanel);
    console.log('✅ linkSystem v2 bereit (Befehle: /setup-link, /setup-namechange)');
  };
  client.once('clientReady', start);
  client.once('ready', start);

  client.on('interactionCreate', async (i) => {
    try {
      if (i.isChatInputCommand() && (i.commandName === 'setup-link' || i.commandName === 'setup-namechange')) {
        if (!i.inGuild() || !i.memberPermissions || !i.memberPermissions.has(PermissionsBitField.Flags.ManageGuild)) {
          return reply(i, '❌ You need the **Manage Server** permission.');
        }
        await i.channel.send(i.commandName === 'setup-link' ? linkPanel() : namePanel());
        return reply(i, '✅ Posted.');
      }
      const users = getUsers();
      if (!users) { if (i.isRepliable && (i.isButton() || i.isModalSubmit())) return reply(i, '⏳ Database is not ready yet, try again in a moment.'); return; }
      if (i.isButton()) {
        if (i.customId === ID.linkStart) return await onLinkStart(i);
        if (i.customId === ID.linkConfirm) return await onLinkConfirm(i, users);
        if (i.customId === ID.nameStart) return await onNameStart(i, users);
      } else if (i.isModalSubmit()) {
        if (i.customId === ID.linkModal) return await onLinkModal(i, users);
        if (i.customId === ID.nameModal) return await onNameModal(i, users);
      }
    } catch (err) {
      console.error('[linkSystem] Fehler:', err);
      if (!i.replied && !i.deferred && i.isRepliable()) i.reply({ content: '❌ Something went wrong.', flags: EPHEMERAL }).catch(() => {});
    }
  });
}

// Slash-Befehle (werden von bot.js zusammen mit den anderen registriert)
const commands = [
  { name: 'setup-link', description: 'Post the "Link account" button in this channel (admin)', default_member_permissions: '32', dm_permission: false },
  { name: 'setup-namechange', description: 'Post the "Change name" button in this channel (admin)', default_member_permissions: '32', dm_permission: false },
];

module.exports = { init, commands, normalize, nameRegex, stripTags };
