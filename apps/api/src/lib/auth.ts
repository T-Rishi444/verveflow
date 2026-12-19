import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { AuthTokenPayloadSchema, type AuthTokenPayload } from "@mint/shared";
import { getEnv } from "../config/env.js";

const BCRYPT_ROUNDS = 10;

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function generateWebhookSecret(): string {
  return crypto.randomBytes(32).toString("hex");
}

function getJwtKey(): Uint8Array {
  return new TextEncoder().encode(getEnv().JWT_SECRET);
}

export async function signAccessToken(payload: AuthTokenPayload): Promise<string> {
  const env = getEnv();
  return new SignJWT({
    tenantId: payload.tenantId,
    tenantSlug: payload.tenantSlug,
    email: payload.email,
    name: payload.name,
    role: payload.role,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(payload.sub)
    .setIssuedAt()
    .setExpirationTime(env.JWT_EXPIRES_IN)
    .sign(getJwtKey());
}

export async function verifyAccessToken(token: string): Promise<AuthTokenPayload> {
  const { payload } = await jwtVerify(token, getJwtKey(), {
    algorithms: ["HS256"],
  });
  return AuthTokenPayloadSchema.parse({
    sub: payload.sub,
    tenantId: payload.tenantId,
    tenantSlug: payload.tenantSlug,
    email: payload.email,
    name: payload.name,
    role: payload.role,
  });
}

export interface PlatformAdminTokenPayload {
  sub: string;
  email: string;
  name: string;
  role: "superadmin";
  isPlatformAdmin: true;
}

export async function signPlatformAdminToken(
  payload: Omit<PlatformAdminTokenPayload, "role" | "isPlatformAdmin">
): Promise<string> {
  const env = getEnv();
  return new SignJWT({
    email: payload.email,
    name: payload.name,
    role: "superadmin",
    isPlatformAdmin: true,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(payload.sub)
    .setIssuedAt()
    .setExpirationTime(env.JWT_EXPIRES_IN)
    .sign(getJwtKey());
}

export async function verifyPlatformAdminToken(token: string): Promise<PlatformAdminTokenPayload | null> {
  const { payload } = await jwtVerify(token, getJwtKey(), {
    algorithms: ["HS256"],
  });
  if (payload.isPlatformAdmin !== true || payload.role !== "superadmin") {
    return null;
  }
  return {
    sub: String(payload.sub),
    email: String(payload.email),
    name: String(payload.name),
    role: "superadmin",
    isPlatformAdmin: true,
  };
}

export function timingSafeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}
