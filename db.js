const Database = require('better-sqlite3');
const db = new Database('67_counter.db');

db.exec(`
  CREATE TABLE IF NOT EXISTS counts (
    guild_id TEXT NOT NULL,
    category TEXT NOT NULL,
    isolated INTEGER NOT NULL DEFAULT 0,
    embedded INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (guild_id, category)
  );

  CREATE TABLE IF NOT EXISTS seen_items (
    guild_id TEXT NOT NULL,
    category TEXT NOT NULL,
    target_id TEXT NOT NULL,
    hash TEXT NOT NULL,
    isolated INTEGER NOT NULL DEFAULT 0,
    embedded INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (guild_id, category, target_id)
  );

  CREATE TABLE IF NOT EXISTS boards (
    guild_id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL,
    message_id TEXT NOT NULL
  );
`);

function upsertDelta(guildId, category, dIso, dEmb) {
  if (!dIso && !dEmb) return;
  db.prepare(`
    INSERT INTO counts (guild_id, category, isolated, embedded)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(guild_id, category)
    DO UPDATE SET
      isolated = MAX(0, isolated + excluded.isolated),
      embedded = MAX(0, embedded + excluded.embedded)
  `).run(guildId, category, dIso, dEmb);
}

function setCategoryExact(guildId, category, iso, emb) {
  db.prepare(`
    INSERT INTO counts (guild_id, category, isolated, embedded)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(guild_id, category)
    DO UPDATE SET isolated = excluded.isolated, embedded = excluded.embedded
  `).run(guildId, category, iso, emb);
}

function applySnapshot(guildId, category, targetId, hash, newIso, newEmb) {
  const prev = db.prepare(`
    SELECT hash, isolated, embedded FROM seen_items
    WHERE guild_id = ? AND category = ? AND target_id = ?
  `).get(guildId, category, targetId);

  if (prev && prev.hash === hash) return { iso: 0, emb: 0 };

  const oldIso = prev ? prev.isolated : 0;
  const oldEmb = prev ? prev.embedded : 0;

  db.prepare(`
    INSERT INTO seen_items (guild_id, category, target_id, hash, isolated, embedded)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(guild_id, category, target_id)
    DO UPDATE SET hash = excluded.hash, isolated = excluded.isolated, embedded = excluded.embedded
  `).run(guildId, category, targetId, hash, newIso, newEmb);

  const dIso = newIso - oldIso;
  const dEmb = newEmb - oldEmb;
  upsertDelta(guildId, category, dIso, dEmb);
  return { iso: dIso, emb: dEmb };
}

function getGuildSummary(guildId) {
  const cats = ['messages', 'reactions', 'channels', 'profiles', 'media'];
  const rows = db.prepare(`SELECT * FROM counts WHERE guild_id = ?`).all(guildId);
  const byCat = Object.fromEntries(cats.map((c) => [c, { isolated: 0, embedded: 0 }]));
  for (const r of rows) {
    if (byCat[r.category]) byCat[r.category] = { isolated: r.isolated, embedded: r.embedded };
  }
  let isoTotal = 0;
  let embTotal = 0;
  for (const c of cats) {
    isoTotal += byCat[c].isolated;
    embTotal += byCat[c].embedded;
  }
  return { byCat, isoTotal, embTotal, grandTotal: isoTotal + embTotal };
}

function getGlobalGrandTotal() {
  const r = db.prepare(`SELECT COALESCE(SUM(isolated + embedded), 0) AS t FROM counts`).get();
  return r.t;
}

function setBoard(guildId, channelId, messageId) {
  db.prepare(`
    INSERT INTO boards (guild_id, channel_id, message_id) VALUES (?, ?, ?)
    ON CONFLICT(guild_id) DO UPDATE SET channel_id = excluded.channel_id, message_id = excluded.message_id
  `).run(guildId, channelId, messageId);
}

function getBoard(guildId) {
  return db.prepare(`SELECT * FROM boards WHERE guild_id = ?`).get(guildId);
}

module.exports = {
  upsertDelta,
  setCategoryExact,
  applySnapshot,
  getGuildSummary,
  getGlobalGrandTotal,
  setBoard,
  getBoard,
};