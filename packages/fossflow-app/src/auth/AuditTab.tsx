// Admin panel: the audit log - who did what and when.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { adminApi, type AuditEntry, type User } from './authApi';

const CATEGORIES = ['diagram.', 'link.', 'auth.', 'user.', 'group.', 'token.', 'settings.'];
const PAGE = 100;

export const AuditTab = () => {
  const { t, i18n } = useTranslation();
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [more, setMore] = useState(false);
  const [users, setUsers] = useState<User[]>([]);
  const [user, setUser] = useState('');
  const [action, setAction] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(
    (before?: string) => {
      adminApi
        .audit({ user, action, q: query, before, limit: PAGE })
        .then((r) => {
          setEntries((prev) => (before ? [...prev, ...r.entries] : r.entries));
          setMore(r.more);
        })
        .catch((e: Error) => {
          setError(e.message);
        });
    },
    [user, action, query]
  );
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    adminApi.users().then(setUsers).catch(() => {});
  }, []);

  // A value from the log in plain words
  const value = (field: string, v: unknown): string => {
    if (v === null || v === undefined || v === '') return '—';
    if (typeof v === 'boolean') return v ? t('audit.yes') : t('audit.no');
    if (Array.isArray(v)) {
      if (!v.length) return '—';
      // Sharing lists are "who (view|edit)"
      return v
        .map((x) => {
          return String(x)
            .replace(/ \(view\)$/, ` (${t('share.canView')})`)
            .replace(/ \(edit\)$/, ` (${t('share.canEdit')})`);
        })
        .join(', ');
    }
    if (typeof v === 'object') {
      const { from, to } = v as { from?: unknown; to?: unknown };
      return `${value(field, from)} → ${value(field, to)}`;
    }
    if (field === 'role') return t(`auth.role.${v}`);
    if (field === 'visibility') return t(`share.${v}`);
    if (field === 'scope') return v === 'write' ? t('account.scopeWrite') : t('account.scopeRead');
    if (field === 'expiresAt') return new Date(String(v)).toLocaleDateString(i18n.language);
    return String(v);
  };
  const details = (e: AuditEntry) => {
    return Object.entries(e.details ?? {})
      .map(([k, v]) => {
        return `${t(`audit.field.${k}`, { defaultValue: k })}: ${value(k, v)}`;
      })
      .join(' · ');
  };

  const search = (e: FormEvent) => {
    e.preventDefault();
    setQuery(q);
  };

  return (
    <>
      <form className="auth-inline-form" onSubmit={search}>
        <select value={user} onChange={(e) => setUser(e.target.value)} aria-label={t('admin.user')}>
          <option value="">{t('audit.everyone')}</option>
          {users.map((u) => {
            return (
              <option key={u.id} value={u.email}>
                {u.email}
              </option>
            );
          })}
        </select>
        <select value={action} onChange={(e) => setAction(e.target.value)} aria-label={t('audit.what')}>
          <option value="">{t('audit.allActions')}</option>
          {CATEGORIES.map((c) => {
            return (
              <option key={c} value={c}>
                {t(`audit.category.${c.slice(0, -1)}`)}
              </option>
            );
          })}
        </select>
        <input placeholder={t('audit.search')} value={q} onChange={(e) => setQ(e.target.value)} />
        <button type="submit" className="auth-secondary">{t('audit.searchButton')}</button>
        <a className="auth-link" href="/api/admin/audit.csv" download>
          {t('audit.downloadCsv')}
        </a>
      </form>
      {error && <div className="auth-error">{error}</div>}
      {entries.length === 0 ? (
        <p className="auth-muted">{t('audit.empty')}</p>
      ) : (
        <table className="auth-table auth-audit">
          <thead>
            <tr>
              <th>{t('audit.when')}</th>
              <th>{t('audit.who')}</th>
              <th>{t('audit.what')}</th>
              <th>{t('audit.details')}</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((e, i) => {
              return (
                <tr key={`${e.at}-${i}`}>
                  <td className="auth-nowrap">{new Date(e.at).toLocaleString(i18n.language)}</td>
                  <td>
                    {e.user ?? '—'}
                    {e.via && <div className="auth-muted">{t('audit.viaToken', { name: e.via })}</div>}
                  </td>
                  <td>
                    {t(`audit.action.${e.action}`, { defaultValue: e.action })}
                    {e.target?.name && <div className="auth-muted">{e.target.name}</div>}
                  </td>
                  <td className="auth-muted">{details(e)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {more && (
        <div className="auth-footer">
          <button type="button" className="auth-secondary" onClick={() => load(entries[entries.length - 1]?.at)}>
            {t('audit.older')}
          </button>
        </div>
      )}
    </>
  );
};
