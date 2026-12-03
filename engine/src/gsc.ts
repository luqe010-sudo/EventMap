// Search Console (read-only): which pages of the site Google already shows in search results.
// Used only by the publication lead-time rule (lead-time.ts). Runs in the publisher role — the
// key never reaches agents that read untrusted pages. Requests go to Google's API only; the key
// file is read here and its contents are never logged.

import { sign } from "node:crypto";
import { readFile } from "node:fs/promises";
import { normalizePath } from "./lead-time.ts";

const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
const API = "https://www.googleapis.com/webmasters/v3/sites";

export class GscError extends Error {}

type ServiceAccount = { client_email: string; private_key: string; private_key_id?: string };
type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

async function readCredentials(file: string): Promise<ServiceAccount> {
  let parsed: unknown;
  try {
    parsed = JSON.parse((await readFile(file, "utf8")).replace(/^﻿/, ""));
  } catch {
    throw new GscError("Nie udało się odczytać pliku klucza Search Console.");
  }
  const value = parsed as Partial<ServiceAccount> & { type?: string };
  if (value?.type !== "service_account" || typeof value.client_email !== "string" || typeof value.private_key !== "string") {
    throw new GscError("Plik klucza Search Console nie jest kluczem konta serwisowego.");
  }
  return value as ServiceAccount;
}

async function requestJson(fetchImpl: FetchLike, url: string, operation: string, init: RequestInit): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetchImpl(url, { ...init, redirect: "error", signal: AbortSignal.timeout(30_000) });
  } catch {
    throw new GscError(`${operation}: brak połączenia z Google.`);
  }
  const body = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!response.ok) throw new GscError(`${operation}: HTTP ${response.status}.`);
  if (!body || typeof body !== "object") throw new GscError(`${operation}: nieprawidłowa odpowiedź.`);
  return body;
}

async function accessToken(credentials: ServiceAccount, fetchImpl: FetchLike, now: Date): Promise<string> {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const iat = Math.floor(now.getTime() / 1000);
  const assertion = `${encode({ alg: "RS256", typ: "JWT", kid: credentials.private_key_id })}.${encode({ iss: credentials.client_email, scope: SCOPE, aud: TOKEN_ENDPOINT, iat, exp: iat + 3600 })}`;
  let signature: string;
  try {
    signature = sign("RSA-SHA256", Buffer.from(assertion), credentials.private_key).toString("base64url");
  } catch {
    throw new GscError("Nie udało się podpisać żądania tokenu (klucz Search Console).");
  }
  const token = await requestJson(fetchImpl, TOKEN_ENDPOINT, "Token OAuth", {
    method: "POST",
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${assertion}.${signature}` })
  });
  if (typeof token.access_token !== "string" || !token.access_token) throw new GscError("Google nie zwrócił tokenu OAuth.");
  return token.access_token;
}

const day = (date: Date) => date.toISOString().slice(0, 10);

/**
 * Paths of pages with at least one impression in the last `days` days (fresh data included).
 * An impression proves the page is indexed; pages without one may be indexed too, but we only
 * trust what Google has shown.
 */
export async function fetchPagesWithImpressions(input: {
  credentialsFile: string; site: string; now: Date; days?: number; fetchImpl?: FetchLike;
}): Promise<{ paths: string[]; days: number }> {
  const fetchImpl = input.fetchImpl ?? ((url, init) => fetch(url, init));
  const days = input.days ?? 28;
  const token = await accessToken(await readCredentials(input.credentialsFile), fetchImpl, input.now);
  const endDate = day(input.now);
  const startDate = day(new Date(input.now.getTime() - (days - 1) * 86400_000));
  const paths = new Set<string>();
  const rowLimit = 25000;
  for (let startRow = 0; startRow < 100_000; startRow += rowLimit) {
    const body = await requestJson(fetchImpl, `${API}/${encodeURIComponent(input.site)}/searchAnalytics/query`, "Search Console", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ startDate, endDate, dimensions: ["page"], type: "web", dataState: "all", rowLimit, startRow })
    });
    const rows = Array.isArray(body.rows) ? body.rows as Array<{ keys?: unknown[]; impressions?: number }> : [];
    for (const row of rows) {
      const page = row.keys?.[0];
      if (typeof page === "string" && (row.impressions ?? 0) > 0) paths.add(normalizePath(page));
    }
    if (rows.length < rowLimit) break;
  }
  return { paths: [...paths], days };
}
