/** Owns authenticated read models for wallet, inventory, mail and public leaderboard score. */

import { CURRENCY_CODES, WELCOME_MAIL, leaderboardScore } from "../core/rules.mjs";

export function getProfile(db, config, session) {
  const walletRows = db.prepare("SELECT currency, balance_minor FROM wallets WHERE account_id = ?").all(session.accountId);
  const balances = Object.fromEntries(CURRENCY_CODES.map((code) => [code, 0]));
  for (const row of walletRows) balances[row.currency] = Number(row.balance_minor);
  const inventoryRows = db.prepare("SELECT item_id, qty FROM inventory WHERE character_id = ? ORDER BY item_id").all(session.characterId);
  const inventory = Object.fromEntries(inventoryRows.map((row) => [row.item_id, Number(row.qty)]));
  const mailRows = db.prepare("SELECT mail_id, mail_key, items_json, claimed_at FROM mail WHERE account_id = ? ORDER BY created_at").all(session.accountId);
  const mail = mailRows.map((row) => ({
    mail_id: row.mail_id,
    mail_key: row.mail_key,
    items: JSON.parse(row.items_json),
    claimed: row.claimed_at !== null,
    claimed_at: row.claimed_at,
  }));
  const character = db.prepare("SELECT created_at FROM characters WHERE character_id = ?").get(session.characterId);
  const lastSeenAtMs = Number(db.prepare("SELECT last_seen_at_ms FROM accounts WHERE account_id = ?").get(session.accountId).last_seen_at_ms);
  return {
    account_id: session.accountId,
    character_id: session.characterId,
    display_name: session.displayName,
    save_version: session.saveVersion,
    balances,
    inventory,
    leaderboard_score: leaderboardScore(inventoryRows),
    mail,
    last_seen_at: new Date(lastSeenAtMs).toISOString(),
    server_time: new Date(config.now()).toISOString(),
    welcome_mail_key: WELCOME_MAIL.mailId,
    character_created_at: character.created_at,
  };
}
