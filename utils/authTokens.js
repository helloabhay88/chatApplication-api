import crypto from 'crypto';
import jwt from 'jsonwebtoken';

export const ACCESS_TOKEN_MAX_AGE_MS = 15 * 60 * 1000; // 15 minutes
export const REFRESH_TOKEN_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export function signAccessToken(userId) {
  return jwt.sign({ id: userId }, process.env.JWT_KEY, { expiresIn: '15m' });
}

export function generateRefreshToken() {
  return crypto.randomBytes(40).toString('hex');
}

export function getCookieOptions(maxAge) {
  const isProd = process.env.NODE_ENV === 'production';
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? 'none' : 'lax',
    maxAge,
    path: '/',
  };
}

export function setAuthCookies(res, accessToken, refreshToken) {
  res.cookie('accessToken', accessToken, getCookieOptions(ACCESS_TOKEN_MAX_AGE_MS));
  if (refreshToken) {
    res.cookie('refreshToken', refreshToken, getCookieOptions(REFRESH_TOKEN_MAX_AGE_MS));
  }
}

export function clearAuthCookies(res) {
  const opts = getCookieOptions(0);
  res.clearCookie('accessToken', opts);
  res.clearCookie('refreshToken', opts);
}

export function parseCookieHeader(cookieHeader = '') {
  const cookies = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    if (key) cookies[key] = val;
  }
  return cookies;
}
