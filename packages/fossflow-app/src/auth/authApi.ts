// Calls to ArchFlow's login API (/api/auth, /api/admin). Only used when the
// server runs with logins (AUTH_MODE=local).
import i18n from '../i18n';

export type Role = 'admin' | 'editor' | 'viewer';

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  disabled: boolean;
  apiAccess: boolean;
  canUseApi: boolean;
  mustChangePassword: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface ApiToken {
  id: string;
  name: string;
  prefix: string;
  scope: 'read' | 'write';
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  user?: string | null;
  token?: string;
}

export interface Group {
  id: string;
  name: string;
  createdAt: string;
  members: { id: string; email: string; name: string; role: Role }[];
}

// One line of the audit log
export interface AuditEntry {
  at: string;
  user: string | null;
  via?: string;
  ip: string | null;
  action: string;
  target: { type?: string; name?: string };
  details?: Record<string, unknown>;
}

export interface AdminSettings {
  apiAccessForAll: boolean;
  publicAccess: boolean;
}

// An error with the server's message (already in plain words)
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
  }
}

// The server answers in English; known messages are shown in the UI language
const SERVER_ERRORS: Record<string, string> = {
  'Wrong e-mail or password': 'errors.wrongLogin',
  'Too many failed attempts. Try again in 15 minutes.': 'errors.tooMany',
  'This account is disabled': 'errors.disabled',
  'Enter a valid e-mail address': 'errors.email',
  'The password must have at least 8 characters': 'errors.passwordShort',
  'The current password is wrong': 'errors.currentWrong',
  'A user with this e-mail already exists': 'errors.exists',
  'ArchFlow needs at least one active administrator': 'errors.lastAdmin',
  "You can't disable yourself or take away your own admin role": 'errors.self',
  "You can't delete yourself": 'errors.self',
  'Give the token a name': 'errors.tokenName',
  'API and MCP access is not allowed for you': 'errors.noApi',
  'A group with this name already exists': 'errors.groupExists',
  'Give the group a name': 'errors.groupName'
};
const translateError = (message: string) => {
  const key = SERVER_ERRORS[message];
  return key ? i18n.t(key) : message;
};

const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await res.json().catch(() => {
    return null;
  });
  if (!res.ok) throw new ApiError(translateError(data?.error ?? `HTTP ${res.status}`), res.status);
  return data as T;
};

export const authApi = {
  me: () => {
    return call<{ user: User }>('GET', '/api/auth/me');
  },
  login: (email: string, password: string) => {
    return call<{ user: User }>('POST', '/api/auth/login', { email, password });
  },
  setup: (email: string, name: string, password: string) => {
    return call<{ user: User }>('POST', '/api/auth/setup', { email, name, password });
  },
  logout: () => {
    return call<{ success: boolean }>('POST', '/api/auth/logout');
  },
  changePassword: (currentPassword: string, newPassword: string) => {
    return call<{ user: User }>('POST', '/api/auth/password', { currentPassword, newPassword });
  },
  tokens: () => {
    return call<ApiToken[]>('GET', '/api/auth/tokens');
  },
  createToken: (name: string, scope: 'read' | 'write', expiresInDays: number | null) => {
    return call<ApiToken>('POST', '/api/auth/tokens', { name, scope, expiresInDays });
  },
  revokeToken: (id: string) => {
    return call<{ success: boolean }>('DELETE', `/api/auth/tokens/${encodeURIComponent(id)}`);
  }
};

export const adminApi = {
  users: () => {
    return call<User[]>('GET', '/api/admin/users');
  },
  addUser: (email: string, name: string, role: Role, apiAccess: boolean) => {
    return call<{ user: User; temporaryPassword: string }>('POST', '/api/admin/users', { email, name, role, apiAccess });
  },
  updateUser: (id: string, change: Partial<Pick<User, 'name' | 'role' | 'disabled' | 'apiAccess'>>) => {
    return call<User>('PATCH', `/api/admin/users/${encodeURIComponent(id)}`, change);
  },
  resetPassword: (id: string) => {
    return call<{ temporaryPassword: string }>('POST', `/api/admin/users/${encodeURIComponent(id)}/reset-password`);
  },
  deleteUser: (id: string) => {
    return call<{ success: boolean }>('DELETE', `/api/admin/users/${encodeURIComponent(id)}`);
  },
  settings: () => {
    return call<AdminSettings>('GET', '/api/admin/settings');
  },
  updateSettings: (change: Partial<AdminSettings>) => {
    return call<AdminSettings>('PATCH', '/api/admin/settings', change);
  },
  tokens: () => {
    return call<ApiToken[]>('GET', '/api/admin/tokens');
  },
  revokeToken: (id: string) => {
    return call<{ success: boolean }>('DELETE', `/api/admin/tokens/${encodeURIComponent(id)}`);
  },
  groups: () => {
    return call<Group[]>('GET', '/api/admin/groups');
  },
  addGroup: (name: string) => {
    return call<Group>('POST', '/api/admin/groups', { name, members: [] });
  },
  updateGroup: (id: string, change: { name?: string; members?: string[] }) => {
    return call<Group>('PATCH', `/api/admin/groups/${encodeURIComponent(id)}`, change);
  },
  deleteGroup: (id: string) => {
    return call<{ success: boolean }>('DELETE', `/api/admin/groups/${encodeURIComponent(id)}`);
  },
  audit: (filter: { user?: string; action?: string; q?: string; before?: string; limit?: number }) => {
    const params = new URLSearchParams();
    Object.entries(filter).forEach(([k, v]) => {
      if (v !== undefined && v !== '') params.set(k, String(v));
    });
    return call<{ entries: AuditEntry[]; more: boolean }>('GET', `/api/admin/audit?${params}`);
  }
};

// Sharing a diagram (its owner or an administrator)
export interface SharePerson {
  id: string;
  email: string;
  name: string;
  role: Role;
  access?: 'view' | 'edit';
}

export interface ShareLink {
  id: string;
  prefix: string;
  createdAt: string;
  createdBy: string;
  expiresAt: string | null;
}

export interface ShareGroup {
  id: string;
  name: string;
  members: number;
  access?: 'view' | 'edit';
}

export interface Sharing {
  visibility: 'team' | 'private';
  owner: string | null;
  users: SharePerson[];
  groups: ShareGroup[];
  links: ShareLink[];
  people: SharePerson[];
  allGroups: ShareGroup[];
}

const diagramPath = (id: string) => {
  return `/api/diagrams/${encodeURIComponent(id)}`;
};

export const sharingApi = {
  get: (id: string) => {
    return call<Sharing>('GET', `${diagramPath(id)}/sharing`);
  },
  update: (
    id: string,
    change: {
      visibility?: 'team' | 'private';
      users?: { id: string; access: 'view' | 'edit' }[];
      groups?: { id: string; access: 'view' | 'edit' }[];
    }
  ) => {
    return call<Sharing>('PUT', `${diagramPath(id)}/sharing`, change);
  },
  createLink: (id: string, expiresInDays: number | null) => {
    return call<{ id: string; token: string; expiresAt: string | null }>('POST', `${diagramPath(id)}/links`, { expiresInDays });
  },
  revokeLink: (id: string, linkId: string) => {
    return call<{ success: boolean }>('DELETE', `${diagramPath(id)}/links/${encodeURIComponent(linkId)}`);
  }
};
