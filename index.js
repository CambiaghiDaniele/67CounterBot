require('dotenv').config();
const {
  Client,
  GatewayIntentBits,
  Partials,
  EmbedBuilder,
  SlashCommandBuilder,
  ChannelType,
  MessageFlags,
  REST,
  Routes,
  ActivityType,
} = require('discord.js');
const {
  setCategoryExact,
  applySnapshot,
  getGuildSummary,
  getGlobalGrandTotal,
  setBoard,
  getBoard,
} = require('./db');
const { count67Split, hashText, analyzeMedia } = require('./ocr');

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.GuildMembers,
  ],
  partials: [Partials.Message, Partials.Channel, Partials.Reaction, Partials.User],
});

function buildBoardEmbed(guild) {
  const s = getGuildSummary(guild.id);
  
  // Calcolo percentuali per rendere visivamente l'impatto di "67 esatto" vs "incluso"
  const total = s.grandTotal || 1;
  const isoPct = Math.round((s.isoTotal / total) * 100);
  const embPct = Math.round((s.embTotal / total) * 100);

  // Barra di avanzamento grafica (10 blocchi)
  const barLength = 10;
  const isoBlocks = Math.round((s.isoTotal / total) * barLength);
  const embBlocks = barLength - isoBlocks;
  const progressBar = '🟦'.repeat(isoBlocks) + '🔸'.repeat(embBlocks);

  const embed = new EmbedBuilder()
    .setTitle(`📊 Registro Statistiche • ${guild.name}`)
    .setDescription(
      `||*Ogni 67 presente nel server, scovato e catalogato*||\n\n` +
      `🏆 **CONTEGGIO TOTALE: \`${s.grandTotal.toLocaleString()}\`**\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `🔢 **Solo "67" (Numero Esatto):** \`${s.isoTotal.toLocaleString()}\` (${isoPct}%)\n` +
      `🔗 **Nei testi / Altri numeri:** \`${s.embTotal.toLocaleString()}\` (${embPct}%)\n` +
      `\`[${progressBar}]\`\n`
    )
    .addFields(
      {
        name: '💬 Messaggi in Chat',
        value: `└ 🔢 Esatti: **${s.byCat.messages.isolated}** · 🔗 Inclusi: **${s.byCat.messages.embedded}**`,
        inline: false
      },
      {
        name: '🎭 Reazioni ed Emoji',
        value: `└ 🔢 Esatti: **${s.byCat.reactions.isolated}** · 🔗 Inclusi: **${s.byCat.reactions.embedded}**`,
        inline: false
      },
      {
        name: '📁 Canali & Descrizioni',
        value: `└ 🔢 Esatti: **${s.byCat.channels.isolated}** · 🔗 Inclusi: **${s.byCat.channels.embedded}**`,
        inline: false
      },
      {
        name: '👤 Profili, Nickname & Bio',
        value: `└ 🔢 Esatti: **${s.byCat.profiles.isolated}** · 🔗 Inclusi: **${s.byCat.profiles.embedded}**`,
        inline: false
      },
      {
        name: '🖼️ Foto, GIF & Riconoscimento Media',
        value: `└ 🔢 Esatti: **${s.byCat.media.isolated}** · 🔗 Inclusi: **${s.byCat.media.embedded}**`,
        inline: false
      }
    )
    .setColor('#3498db') // Bel blu/ciano elettrico coordinato
    .setThumbnail(guild.iconURL({ dynamic: true }) || null)
    .setFooter({ 
      text: `🤖 67-Counter • Aggiornato automaticamente ogni 5 min • Usa /stats67 per i dettagli`, 
      iconURL: client.user.displayAvatarURL() 
    })
    .setTimestamp();

  return embed;
}

async function updatePresence() {
  const total = getGlobalGrandTotal();
  client.user?.setPresence({
    activities: [{ name: `${total} totali 67`, type: ActivityType.Watching }],
    status: 'online',
  });
}

async function refreshBoard(guild) {
  const board = getBoard(guild.id);
  if (!board) return;
  try {
    const ch = await client.channels.fetch(board.channel_id);
    const msg = await ch.messages.fetch(board.message_id);
    await msg.edit({ embeds: [buildBoardEmbed(guild)] });
  } catch {
    // messaggio o canale rimosso
  }
}

async function processMessage(message) {
  if (!message.guild || message.author?.bot) return;
  if (message.partial) {
    try { await message.fetch(); } catch { return; }
  }

  const content = message.content || '';
  const msgSplit = count67Split(content);
  applySnapshot(
    message.guild.id,
    'messages',
    message.id,
    hashText(content),
    msgSplit.isolated,
    msgSplit.embedded
  );

  let mIso = 0;
  let mEmb = 0;
  const mediaParts = [];

  for (const [, att] of message.attachments) {
    const r = await analyzeMedia(att.url, att.name || '');
    mIso += r.isolated;
    mEmb += r.embedded;
    mediaParts.push(att.url);
  }
  for (const emb of message.embeds) {
    const t = count67Split(`${emb.title || ''} ${emb.description || ''}`);
    mIso += t.isolated;
    mEmb += t.embedded;
    for (const u of [emb.image?.url, emb.thumbnail?.url, emb.video?.url].filter(Boolean)) {
      const r = await analyzeMedia(u);
      mIso += r.isolated;
      mEmb += r.embedded;
      mediaParts.push(u);
    }
  }

  if (mediaParts.length || mIso || mEmb) {
    applySnapshot(
      message.guild.id,
      'media',
      message.id,
      hashText(mediaParts.join('|')),
      mIso,
      mEmb
    );
  }
}

async function scanStructure(guild) {
  const channels = await guild.channels.fetch();
  let cIso = 0, cEmb = 0;
  for (const [, ch] of channels) {
    if (!ch) continue;
    const r = count67Split(`${ch.name} ${ch.topic || ''}`);
    cIso += r.isolated;
    cEmb += r.embedded;
  }
  setCategoryExact(guild.id, 'channels', cIso, cEmb);

  const members = await guild.members.fetch();
  let pIso = 0, pEmb = 0;
  for (const [, m] of members) {
    const r = count67Split(`${m.user.username} ${m.user.globalName || ''} ${m.nickname || ''}`);
    pIso += r.isolated;
    pEmb += r.embedded;
  }
  setCategoryExact(guild.id, 'profiles', pIso, pEmb);
}

const SIX_EMOJIS = new Set(['6️⃣', '6']);
const SEVEN_EMOJIS = new Set(['7️⃣', '7']);

function isSixEmoji(emoji) {
  const name = (emoji?.name || '').trim();
  return SIX_EMOJIS.has(name) || name === 'keycap_6';
}

function isSevenEmoji(emoji) {
  const name = (emoji?.name || '').trim();
  return SEVEN_EMOJIS.has(name) || name === 'keycap_7';
}

async function syncSingleReaction(reaction, user, remove = false) {
  if (user?.bot) return;
  if (reaction.partial) {
    try { await reaction.fetch(); } catch { return; }
  }
  const message = reaction.message;
  const guild = message.guild;
  if (!guild) return;

  const emojiName = reaction.emoji.name || '';
  const r = count67Split(emojiName);
  const targetId = `${message.id}:${reaction.emoji.id || emojiName}:${user.id}`;
  const iso = remove ? 0 : r.isolated;
  const emb = remove ? 0 : r.embedded;
  const hash = hashText(`${remove ? 'removed' : 'added'}:${iso}:${emb}`);

  applySnapshot(guild.id, 'reactions', targetId, hash, iso, emb);
}

async function syncCombo67Reaction(message) {
  if (!message?.guild) return;
  if (message.partial) {
    try { await message.fetch(); } catch { return; }
  }

  let hasSix = false;
  let hasSeven = false;

  for (const [, reaction] of message.reactions.cache) {
    if (reaction.partial) {
      try { await reaction.fetch(); } catch { continue; }
    }
    if ((reaction.count || 0) <= 0) continue;
    if (isSixEmoji(reaction.emoji)) hasSix = true;
    if (isSevenEmoji(reaction.emoji)) hasSeven = true;
  }

  const comboIso = hasSix && hasSeven ? 1 : 0;
  const targetId = `combo67:${message.id}`;
  const hash = hashText(`${hasSix ? 1 : 0}:${hasSeven ? 1 : 0}`);

  applySnapshot(message.guild.id, 'reactions', targetId, hash, comboIso, 0);
}

const BACKFILLABLE_TYPES = new Set([
  ChannelType.GuildText,
  ChannelType.GuildVoice,
  ChannelType.GuildStageVoice,
]);

function getBackfillableChannels(guild) {
  return [...guild.channels.cache.values()].filter((ch) => {
    if (!ch || !BACKFILLABLE_TYPES.has(ch.type)) return false;
    const me = guild.members.me;
    if (!me) return false;
    const perms = ch.permissionsFor(me);
    return Boolean(perms?.has('ViewChannel') && perms?.has('ReadMessageHistory'));
  });
}

async function backfillChannel(ch, maxMsgs, onBatch) {
  let before;
  let fetchedTotal = 0;

  while (fetchedTotal < maxMsgs) {
    const limit = Math.min(100, maxMsgs - fetchedTotal);
    const batch = await ch.messages.fetch({ limit, before });
    if (!batch.size) break;

    for (const [, m] of batch) {
      await processMessage(m);
      if (typeof syncCombo67Reaction === 'function') {
        await syncCombo67Reaction(m);
      }
      fetchedTotal++;
      if (fetchedTotal >= maxMsgs) break;
    }

    before = batch.last().id;
    if (onBatch) onBatch(fetchedTotal);
    await new Promise((r) => setTimeout(r, 800));
  }

  return fetchedTotal;
}

client.once('clientReady', async () => {
  const commands = [
    new SlashCommandBuilder().setName('stats67').setDescription('Mostra il conteggio 67'),
    new SlashCommandBuilder().setName('scan67').setDescription('Ricalcola canali e profili'),
    new SlashCommandBuilder()
      .setName('setupboard')
      .setDescription('Crea/aggiorna la bacheca automatica in questo canale'),
    new SlashCommandBuilder()
      .setName('backfill67')
      .setDescription('Scansiona i messaggi storici del canale corrente')
      .addIntegerOption((o) =>
        o.setName('limit').setDescription('Max messaggi (100-50000)').setMinValue(100).setMaxValue(50000)
      ),
    new SlashCommandBuilder()
      .setName('megabackfill')
      .setDescription('Scansiona tutti i canali testuali e vocali del server')
      .addIntegerOption((o) =>
        o
          .setName('limit_per_channel')
          .setDescription('Max messaggi per canale (100-50000)')
          .setMinValue(100)
          .setMaxValue(50000)
      ),
  ].map((c) => c.toJSON());

  const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
  await rest.put(Routes.applicationCommands(process.env.CLIENT_ID), { body: commands });

  for (const [, g] of client.guilds.cache) await scanStructure(g);
  await updatePresence();

  setInterval(async () => {
    for (const [, g] of client.guilds.cache) await refreshBoard(g);
    await updatePresence();
  }, 5 * 60 * 1000);
});

client.on('messageCreate', async (m) => {
  await processMessage(m);
  await updatePresence();
});

client.on('messageUpdate', async (_oldM, newM) => {
  await processMessage(newM);
  await updatePresence();
});

client.on('messageReactionAdd', async (reaction, user) => {
  await syncSingleReaction(reaction, user, false);
  await syncCombo67Reaction(reaction.message);
  await updatePresence();
});

client.on('messageReactionRemove', async (reaction, user) => {
  await syncSingleReaction(reaction, user, true);
  await syncCombo67Reaction(reaction.message);
  await updatePresence();
});

client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  if (interaction.commandName === 'stats67') {
    await interaction.reply({ embeds: [buildBoardEmbed(interaction.guild)] });
  } else if (interaction.commandName === 'scan67') {
    await interaction.deferReply();
    await scanStructure(interaction.guild);
    await updatePresence();
    await interaction.editReply('Canali e profili aggiornati.');
  } else if (interaction.commandName === 'setupboard') {
    await interaction.deferReply({ ephemeral: true });
    const msg = await interaction.channel.send({ embeds: [buildBoardEmbed(interaction.guild)] });
    setBoard(interaction.guild.id, interaction.channel.id, msg.id);
    await interaction.editReply('Bacheca impostata: si aggiornerà ogni 5 minuti.');
  } else if (interaction.commandName === 'backfill67') {
    const maxMsgs = interaction.options.getInteger('limit') || 500;
    await interaction.deferReply();
    const ch = interaction.channel;
    if (!ch || ch.type !== ChannelType.GuildText) {
      return interaction.editReply('Usa questo comando in un canale testuale.');
    }
    let before;
    let fetchedTotal = 0;
    while (fetchedTotal < maxMsgs) {
      const batch = await ch.messages.fetch({ limit: 100, before });
      if (!batch.size) break;
      for (const [, m] of batch) {
        await processMessage(m);
        await syncCombo67Reaction(m);
        fetchedTotal++;
        if (fetchedTotal >= maxMsgs) break;
      }
      before = batch.last().id;
      await new Promise((r) => setTimeout(r, 800));
    }
    await updatePresence();
    await refreshBoard(interaction.guild);
    await interaction.editReply(`Backfill completato su ${fetchedTotal} messaggi.`);
  } else if (interaction.commandName === 'megabackfill') {
    const maxPerChannel = interaction.options.getInteger('limit_per_channel') || 2000;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const guild = interaction.guild;
    if (!guild) {
      return interaction.editReply('Comando disponibile solo in un server.');
    }

    await guild.channels.fetch();
    const channels = getBackfillableChannels(guild);

    if (!channels.length) {
      return interaction.editReply('Nessun canale accessibile trovato.');
    }

    let totalMessages = 0;
    let scannedChannels = 0;
    const errors = [];

    for (const ch of channels) {
      try {
        const count = await backfillChannel(ch, maxPerChannel);
        totalMessages += count;
        scannedChannels++;
      } catch (err) {
        errors.push(`#${ch.name}: ${err?.message || 'errore'}`);
      }
    }

    await updatePresence();
    await refreshBoard(guild);

    let summary =
      `Megabackfill completato: **${totalMessages.toLocaleString()}** messaggi su ` +
      `**${scannedChannels}/${channels.length}** canali (inclusi vocali).`;
    if (errors.length) {
      summary += `\nErrori parziali (${errors.length}): ${errors.slice(0, 5).join(', ')}`;
    }

    await interaction.editReply(summary);
  }
});

client.login(process.env.DISCORD_TOKEN);