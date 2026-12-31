// server/services/tx.js
// Whole-or-nothing changes. Code that runs inside tx() sends every q() to the same
// database connection inside one BEGIN ... COMMIT, so if anything fails halfway
// (a lost connection, a bad row, the server restarting) nothing is changed at all.
// Outside tx(), q() is the same as pool.query().
const { AsyncLocalStorage } = require('async_hooks');
const { pool } = require('../pg');

const current = new AsyncLocalStorage();

// Tests can set hooks.beforeQuery to make a chosen query fail on purpose.
const hooks = { beforeQuery: null };

function q(text, params) {
  if (hooks.beforeQuery) hooks.beforeQuery(text, params);
  const client = current.getStore();
  return (client || pool).query(text, params);
}

async function tx(fn) {
  if (current.getStore()) return fn();          // already inside one: join it
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await current.run(client, fn);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* connection already gone */ }
    throw err;
  } finally {
    client.release();
  }
}

// Wraps an Express handler so all its q() calls are one whole-or-nothing change.
// The answer is sent only after the change is saved; an error answer (4xx) or a
// failure undoes everything the handler wrote.
function atomic(handler) {
  return async (req, res, next) => {
    let out = { status: 200, body: { ok: true } };
    const reply = {
      status(code) { out = { ...out, status: code }; return reply; },
      json(body) { out = { ...out, body }; return reply; },
    };
    try {
      await tx(async () => {
        let failure = null;
        await handler(req, reply, err => { failure = err; });
        if (failure) throw failure;
        if (out.status >= 400) throw Object.assign(new Error('undo'), { send: out });
      });
    } catch (err) {
      if (err && err.send) return res.status(err.send.status).json(err.send.body);
      return next(err);
    }
    return res.status(out.status).json(out.body);
  };
}

module.exports = { q, tx, atomic, hooks };
