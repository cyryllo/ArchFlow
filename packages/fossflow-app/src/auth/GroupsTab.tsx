// Admin panel: groups of users, for sharing a diagram with many people at once.
import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { adminApi, type Group, type User } from './authApi';

const GroupCard = ({ group, users, onChange, onError }: { group: Group; users: User[]; onChange: () => void; onError: (m: string) => void }) => {
  const { t } = useTranslation();
  const [name, setName] = useState(group.name);
  const [person, setPerson] = useState('');
  const memberIds = group.members.map((m) => {
    return m.id;
  });
  const act = (p: Promise<unknown>) => {
    p.then(onChange).catch((e: Error) => {
      onError(e.message);
      setName(group.name);
    });
  };
  const rename = () => {
    const clean = name.trim();
    if (clean && clean !== group.name) act(adminApi.updateGroup(group.id, { name: clean }));
    else setName(group.name);
  };
  const candidates = users.filter((u) => {
    return !u.disabled && !memberIds.includes(u.id);
  });
  return (
    <div className="auth-group">
      <div className="auth-group-head">
        <input
          className="auth-group-name"
          value={name}
          aria-label={t('groups.name')}
          onChange={(e) => setName(e.target.value)}
          onBlur={rename}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
        />
        <span className="auth-muted">{t('groups.count', { count: group.members.length })}</span>
        <button
          type="button"
          className="auth-danger"
          onClick={() => {
            if (window.confirm(t('groups.deleteConfirm', { name: group.name }))) act(adminApi.deleteGroup(group.id));
          }}
        >
          {t('admin.delete')}
        </button>
      </div>
      <div className="auth-chips">
        {group.members.length === 0 && <span className="auth-muted">{t('groups.empty')}</span>}
        {group.members.map((m) => {
          return (
            <span key={m.id} className="auth-chip" title={m.email}>
              {m.name || m.email}
              <button
                type="button"
                aria-label={t('share.remove')}
                onClick={() =>
                  act(
                    adminApi.updateGroup(group.id, {
                      members: memberIds.filter((id) => {
                        return id !== m.id;
                      })
                    })
                  )
                }
              >
                ×
              </button>
            </span>
          );
        })}
      </div>
      {candidates.length > 0 && (
        <div className="auth-inline-form">
          <select value={person} onChange={(e) => setPerson(e.target.value)} aria-label={t('share.person')}>
            <option value="">{t('share.choosePerson')}</option>
            {candidates.map((u) => {
              return (
                <option key={u.id} value={u.id}>
                  {u.name ? `${u.name} (${u.email})` : u.email}
                </option>
              );
            })}
          </select>
          <button
            type="button"
            className="auth-secondary"
            disabled={!person}
            onClick={() => {
              act(adminApi.updateGroup(group.id, { members: [...memberIds, person] }));
              setPerson('');
            }}
          >
            {t('groups.addMember')}
          </button>
        </div>
      )}
    </div>
  );
};

export const GroupsTab = () => {
  const { t } = useTranslation();
  const [groups, setGroups] = useState<Group[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const load = () => {
    Promise.all([adminApi.groups(), adminApi.users()])
      .then(([g, u]) => {
        setGroups(g);
        setUsers(u);
      })
      .catch((e: Error) => {
        setError(e.message);
      });
  };
  useEffect(load, []);
  const create = (e: FormEvent) => {
    e.preventDefault();
    setError('');
    adminApi
      .addGroup(name)
      .then(() => {
        setName('');
        load();
      })
      .catch((err: Error) => {
        setError(err.message);
      });
  };
  return (
    <>
      <p className="auth-intro">{t('groups.intro')}</p>
      <form className="auth-inline-form" onSubmit={create}>
        <input placeholder={t('groups.namePlaceholder')} required value={name} onChange={(e) => setName(e.target.value)} />
        <button type="submit" className="auth-primary">
          {t('groups.create')}
        </button>
      </form>
      {error && <div className="auth-error">{error}</div>}
      {groups.length === 0 && <p className="auth-muted">{t('groups.none')}</p>}
      {groups.map((g) => {
        return (
          <GroupCard
            key={`${g.id}-${g.name}`}
            group={g}
            users={users}
            onChange={() => {
              setError('');
              load();
            }}
            onError={setError}
          />
        );
      })}
    </>
  );
};
