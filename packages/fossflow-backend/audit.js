// The audit log: who did what and when (ArchFlow with logins).
//
// One JSON object per line in <STORAGE_PATH>/.archflow/audit.log, appended,
// never rewritten. At 5 MB the file becomes audit.log.1 (replacing the
// previous one), so the log keeps roughly the last 5-10 MB of history.
// Entries hold e-mails and names, never passwords or tokens.
import fs from 'fs';
import path from 'path';

const MAX_BYTES = 5 * 1024 * 1024;

export const createAudit = ({ dir, enabled }) => {
  const file = path.join(dir, 'audit.log');
  const old = `${file}.1`;

  const rotate = () => {
    try {
      if (fs.statSync(file).size >= MAX_BYTES) fs.renameSync(file, old);
    } catch {
      // no log yet
    }
  };

  // action: e.g. 'diagram.update'; target: { type, name, id? }; details: small object
  const log = (req, action, target = {}, details = {}) => {
    if (!enabled) return;
    const entry = {
      at: new Date().toISOString(),
      user: req?.user?.email ?? null,
      // Changes made with an API token (AI assistants, scripts) show its name
      ...(req?.token ? { via: req.token.name } : {}),
      ip: req?.ip ?? null,
      action,
      target,
      ...(Object.keys(details).length ? { details } : {})
    };
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      rotate();
      fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
    } catch (e) {
      console.error(`Audit log: ${e.message}`);
    }
  };

  const readAll = () => {
    const entries = [];
    for (const f of [old, file]) {
      let text = '';
      try {
        text = fs.readFileSync(f, 'utf8');
      } catch {
        continue;
      }
      for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        try {
          entries.push(JSON.parse(line));
        } catch {
          // a damaged line - skip it
        }
      }
    }
    return entries;
  };

  // Newest first, filtered; `before` (an ISO time) pages back
  const read = ({ limit = 100, before, user, action, q } = {}) => {
    const words = String(q || '')
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    const matches = readAll()
      .filter((e) => {
        if (before && e.at >= before) return false;
        if (user && e.user !== user) return false;
        if (action && !e.action.startsWith(action)) return false;
        if (words.length) {
          const text = JSON.stringify(e).toLowerCase();
          if (!words.every((w) => text.includes(w))) return false;
        }
        return true;
      })
      .reverse();
    const n = Math.min(Math.max(Number(limit) || 100, 1), 1000);
    return { entries: matches.slice(0, n), more: matches.length > n };
  };

  return { enabled, log, read, readAll };
};
