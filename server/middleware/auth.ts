import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { AuthUser, UserRole } from '../../src/types/academic.ts';

// Use server-side process.env.JWT_SECRET with a cryptographically random runtime fallback
const RUNTIME_JWT_SECRET =
  process.env.JWT_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
}

export function signAuthToken(user: AuthUser): string {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      role: user.role,
      fullName: user.fullName,
      hallTicketNo: user.hallTicketNo,
      department: user.department,
    },
    RUNTIME_JWT_SECRET,
    { expiresIn: '12h' }
  );
}

export function verifyAuthToken(token: string): AuthUser | null {
  try {
    const payload = jwt.verify(token, RUNTIME_JWT_SECRET) as jwt.JwtPayload;
    if (!payload || typeof payload.sub !== 'string' || typeof payload.role !== 'string') {
      return null;
    }
    return {
      id: payload.sub,
      email: String(payload.email || ''),
      role: payload.role as UserRole,
      fullName: String(payload.fullName || ''),
      hallTicketNo: typeof payload.hallTicketNo === 'string' ? payload.hallTicketNo : undefined,
      department: typeof payload.department === 'string' ? payload.department : undefined,
    };
  } catch {
    return null;
  }
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  if (!header.startsWith('Bearer ')) return null;
  return header.slice(7).trim() || null;
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  const user = verifyAuthToken(token);
  if (!user) {
    res.status(401).json({ error: 'Session expired or invalid token. Please sign in again.' });
    return;
  }
  req.user = user;
  next();
}

export function requireRole(role: UserRole) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (req.user.role !== role) {
      res.status(403).json({ error: 'You do not have permission to access this resource.' });
      return;
    }
    next();
  };
}

export function requireTeacherOrOwnStudent(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (req.user.role === 'teacher') {
    next();
    return;
  }
  const targetHt = String(req.params.hallTicketNo || '').trim().toUpperCase();
  if (!req.user.hallTicketNo || req.user.hallTicketNo.toUpperCase() !== targetHt) {
    res.status(403).json({ error: 'Students can only access their own academic records.' });
    return;
  }
  next();
}

export function safeString(value: unknown, maxLen = 200): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}
