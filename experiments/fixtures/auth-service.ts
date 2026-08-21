import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export type UserRole = "admin" | "editor" | "viewer";

export interface UserRecord {
  id: string;
  email: string;
  passwordHash: string;
  passwordSalt: string;
  role: UserRole;
  failedAttempts: number;
  lockedUntil: number | null;
}

export interface Session {
  token: string;
  userId: string;
  expiresAt: number;
}

const LOCK_AFTER = 5;
const LOCK_MS = 15 * 60 * 1000;
const SESSION_MS = 8 * 60 * 60 * 1000;

const users = new Map<string, UserRecord>();
const sessions = new Map<string, Session>();

function hashPassword(password: string, salt: string): string {
  return createHash("sha256").update(`${salt}:${password}`).digest("hex");
}

export function registerUser(email: string, password: string, role: UserRole = "viewer"): UserRecord {
  const normalized = email.trim().toLowerCase();
  if (users.has(normalized)) {
    throw new Error("email already registered");
  }
  if (password.length < 10) {
    throw new Error("password too short");
  }
  const salt = randomBytes(16).toString("hex");
  const record: UserRecord = {
    id: randomBytes(8).toString("hex"),
    email: normalized,
    passwordHash: hashPassword(password, salt),
    passwordSalt: salt,
    role,
    failedAttempts: 0,
    lockedUntil: null,
  };
  users.set(normalized, record);
  return record;
}

export function authenticate(email: string, password: string): Session {
  const normalized = email.trim().toLowerCase();
  const user = users.get(normalized);
  const now = Date.now();

  if (!user) {
    throw new Error("invalid credentials");
  }
  if (user.lockedUntil && user.lockedUntil > now) {
    throw new Error("account locked");
  }

  const incoming = Buffer.from(hashPassword(password, user.passwordSalt));
  const stored = Buffer.from(user.passwordHash);
  const ok = incoming.length === stored.length && timingSafeEqual(incoming, stored);

  if (!ok) {
    user.failedAttempts += 1;
    if (user.failedAttempts >= LOCK_AFTER) {
      user.lockedUntil = now + LOCK_MS;
    }
    throw new Error("invalid credentials");
  }

  user.failedAttempts = 0;
  user.lockedUntil = null;

  const session: Session = {
    token: randomBytes(24).toString("hex"),
    userId: user.id,
    expiresAt: now + SESSION_MS,
  };
  sessions.set(session.token, session);
  return session;
}

export function requireRole(token: string, allowed: UserRole[]): UserRecord {
  const session = sessions.get(token);
  if (!session || session.expiresAt < Date.now()) {
    throw new Error("session expired");
  }
  const user = [...users.values()].find((item) => item.id === session.userId);
  if (!user) {
    throw new Error("user missing");
  }
  if (!allowed.includes(user.role)) {
    throw new Error("forbidden");
  }
  return user;
}

export function revokeSession(token: string): boolean {
  return sessions.delete(token);
}
