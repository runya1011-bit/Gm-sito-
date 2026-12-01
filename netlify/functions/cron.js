'use strict';
// Funzione pianificata (netlify.toml: schedule). Chiama ogni giorno /api/reminders con un token derivato da AUTH_SECRET.
const crypto = require('crypto');
exports.handler = async () => {
  const site = (process.env.SITE_URL || '').replace(/\/+$/, '');
  if (!site || !process.env.AUTH_SECRET) return { statusCode: 200, body: 'non configurato' };
  const t = crypto.createHmac('sha256', process.env.AUTH_SECRET).update('cron').digest('hex');
  const r = await fetch(site + '/api/reminders', { headers: { 'x-cron': t } });
  return { statusCode: 200, body: await r.text() };
};
