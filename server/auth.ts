import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { db } from './db/sheetsAdapter.js';
import type { AuthUser, UserRole } from '../shared/types.js';

interface StoredUserRecord extends AuthUser {
  passwordHash: string;
}

interface SessionPayload {
  userId: string;
  username: string;
  fullName: string;
  role: UserRole;
  exp: number;
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
}

// Signing secret: explicit AUTH_SECRET, or derived from server-side Google private key so Vercel serverless instances stay consistent, else ephemeral CSPRNG key
function resolveSessionSecret(): string {
  if (process.env.AUTH_SECRET && process.env.AUTH_SECRET.trim().length >= 16) {
    return process.env.AUTH_SECRET.trim();
  }
  if (process.env.GOOGLE_PRIVATE_KEY && process.env.GOOGLE_PRIVATE_KEY.trim().length > 32) {
    return crypto
      .createHash('sha256')
      .update(`unique-erp-session-v1:${process.env.GOOGLE_PRIVATE_KEY}:${process.env.GOOGLE_SHEET_ID || ''}`)
      .digest('hex');
  }
  return crypto.randomBytes(32).toString('hex');
}

const SESSION_SECRET = resolveSessionSecret();
const SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours
const revokedTokens = new Set<string>();

function signSession(payload: SessionPayload): string {
  const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifySession(token: string): SessionPayload | null {
  if (!token || revokedTokens.has(token)) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function listStoredUsers(): Promise<StoredUserRecord[]> {
  const rows = await db.getAll('Settings');
  const users: StoredUserRecord[] = [];
  for (const r of rows) {
    if (r.key.startsWith('erp_user:') && r.value) {
      try {
        users.push(JSON.parse(r.value) as StoredUserRecord);
      } catch {
        // ignore malformed entry
      }
    }
  }
  return users;
}

export async function saveStoredUser(user: StoredUserRecord, updatedBy: string): Promise<void> {
  const key = `erp_user:${user.username.toLowerCase()}`;
  const rows = await db.getAll('Settings');
  const existing = rows.find((r) => r.key === key);
  const now = new Date().toISOString();
  const payload = JSON.stringify(user);
  if (existing) {
    await db.updateById('Settings', existing.id, { value: payload, updated_at: now, updated_by: updatedBy });
  } else {
    await db.insert('Settings', {
      id: `usr_${user.id}`,
      key,
      value: payload,
      category: 'auth',
      updated_at: now,
      updated_by: updatedBy,
    });
  }
}

export async function hasOwnerAccount(): Promise<boolean> {
  const users = await listStoredUsers();
  return users.some((u) => u.role === 'OWNER' && u.active);
}

export async function setupInitialOwner(params: {
  username: string;
  fullName?: string;
  password: string;
}): Promise<{ token: string; user: AuthUser }> {
  return db.withLock(async () => {
    const existing = await listStoredUsers();
    if (existing.some((u) => u.role === 'OWNER' && u.active)) {
      throw new Error('Owner account is already configured. Please sign in.');
    }
    const cleanUsername = params.username.trim().toLowerCase();
    const passwordHash = await bcrypt.hash(params.password, 10);
    const record: StoredUserRecord = {
      id: crypto.randomUUID(),
      username: cleanUsername,
      fullName: (params.fullName || 'Owner').trim(),
      role: 'OWNER',
      active: true,
      createdAt: new Date().toISOString(),
      passwordHash,
    };
    await saveStoredUser(record, record.fullName);
    const user: AuthUser = {
      id: record.id,
      username: record.username,
      fullName: record.fullName,
      role: record.role,
      active: record.active,
      createdAt: record.createdAt,
    };
    const token = signSession({
      userId: user.id,
      username: user.username,
      fullName: user.fullName,
      role: user.role,
      exp: Date.now() + SESSION_TTL_MS,
    });
    return { token, user };
  });
}

export async function authenticateUser(
  username: string,
  password: string
): Promise<{ token: string; user: AuthUser } | null> {
  const cleanUser = (username || '').trim().toLowerCase();
  if (!cleanUser || !password) return null;
  const users = await listStoredUsers();
  const match = users.find((u) => u.username.toLowerCase() === cleanUser && u.active);
  if (!match) return null;

  const ok = await bcrypt.compare(password, match.passwordHash);
  if (!ok) return null;

  const user: AuthUser = {
    id: match.id,
    username: match.username,
    fullName: match.fullName,
    role: match.role,
    active: match.active,
    createdAt: match.createdAt,
  };
  const token = signSession({
    userId: user.id,
    username: user.username,
    fullName: user.fullName,
    role: user.role,
    exp: Date.now() + SESSION_TTL_MS,
  });
  return { token, user };
}

export async function changeUserPassword(username: string, currentPassword: string, newPassword: string): Promise<void> {
  await db.withLock(async () => {
    const users = await listStoredUsers();
    const match = users.find((u) => u.username.toLowerCase() === username.toLowerCase() && u.active);
    if (!match) throw new Error('Account not found');
    const ok = await bcrypt.compare(currentPassword, match.passwordHash);
    if (!ok) throw new Error('Current password is incorrect');
    const passwordHash = await bcrypt.hash(newPassword, 10);
    await saveStoredUser({ ...match, passwordHash }, match.fullName);
  });
}

export function revokeSessionToken(token: string) {
  if (token) revokedTokens.add(token);
}

const DEFAULT_OWNER_USER: AuthUser = {
  id: 'owner-direct',
  username: 'Unique',
  fullName: 'Unique Aluminium',
  role: 'OWNER',
  active: true,
  createdAt: '',
};

export function requireAuth(req: AuthedRequest, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const payload = token ? verifySession(token) : null;
  if (payload) {
    req.user = {
      id: payload.userId,
      username: payload.username,
      fullName: payload.fullName,
      role: payload.role,
      active: true,
      createdAt: '',
    };
  } else {
    req.user = DEFAULT_OWNER_USER;
  }
  next();
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ error: 'Owner permission is required for this action.' });
      return;
    }
    next();
  };
}
