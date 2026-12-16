import { net } from "electron";

import { DEFAULT_BUILD_URL, parseServerUrl } from "./window";

/** API of the official instance, used as the version reference */
export const OFFICIAL_API_URL = "https://api.stoat.chat";

export type VerifyResult =
  | {
      ok: true;
      /** normalised web client URL to load */
      clientUrl: string;
      apiUrl: string;
      version: string;
      /** non-fatal remark, e.g. version could not be compared */
      note?: string;
    }
  | { ok: false; error: string };

const TIMEOUT_MS = 8000;
const MAX_BODY = 1_000_000;

async function request(url: string, accept: string) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const res = await net.fetch(url, {
      signal: controller.signal,
      headers: { accept },
      redirect: "follow",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const text = await res.text();
    if (text.length > MAX_BODY) throw new Error("response too large");
    return { text, contentType: res.headers.get("content-type") ?? "" };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(url: string): Promise<unknown> {
  return JSON.parse((await request(url, "application/json")).text);
}

type ApiRoot = { revolt: string; features: object; ws: string };

/** Does this look like the root response of a Stoat / Revolt API? */
function isApiRoot(value: unknown): value is ApiRoot {
  const v = value as Partial<ApiRoot> | null;
  return (
    !!v &&
    typeof v === "object" &&
    typeof v.revolt === "string" &&
    /^\d+\.\d+\.\d+/.test(v.revolt) &&
    typeof v.features === "object" &&
    v.features !== null &&
    typeof v.ws === "string"
  );
}

/** Where might the API for this web client live? */
async function candidateApiUrls(origin: URL): Promise<string[]> {
  const candidates: string[] = [];

  // instance discovery document (https://<host>/.well-known/stoat)
  try {
    const doc = (await fetchJson(`${origin.origin}/.well-known/stoat`)) as {
      api?: unknown;
    };
    if (typeof doc?.api === "string") candidates.push(doc.api);
  } catch {
    // not provided, common on single-instance setups
  }

  candidates.push(
    `${origin.origin}/api`,
    origin.origin,
    `${origin.protocol}//api.${origin.host}`,
  );

  return [...new Set(candidates.map((c) => c.replace(/\/+$/, "")))];
}

const majorMinor = (version: string) =>
  version.split(".").slice(0, 2).join(".");

let officialVersion: { value: string; at: number } | undefined;

/** Version of the official API (cached), undefined if unreachable */
async function getOfficialVersion(): Promise<string | undefined> {
  if (officialVersion && Date.now() - officialVersion.at < 5 * 60_000) {
    return officialVersion.value;
  }

  try {
    const root = await fetchJson(`${OFFICIAL_API_URL}/`);
    if (isApiRoot(root)) {
      officialVersion = { value: root.revolt, at: Date.now() };
      return root.revolt;
    }
  } catch {
    // offline or blocked
  }
}

/**
 * Normalise to the URL of the web client to load: the official host maps to
 * its default entrypoint, everything else is used as typed
 */
export function normaliseClientUrl(url: URL): URL {
  const official = new URL(DEFAULT_BUILD_URL);
  if (url.host === official.host && url.pathname === "/") return official;
  return url;
}

/**
 * Check that the address is a running Stoat server of a compatible version
 */
export async function verifyServer(input: string): Promise<VerifyResult> {
  const parsed = parseServerUrl(input);
  if (!parsed) {
    return {
      ok: false,
      error: "Enter a valid web address, e.g. chat.example.com",
    };
  }

  const client = normaliseClientUrl(parsed);

  // 1. is something serving a web page there?
  try {
    const page = await request(client.toString(), "text/html");
    if (!page.contentType.includes("html")) {
      return { ok: false, error: "That address doesn't serve a web app." };
    }
  } catch (e) {
    return {
      ok: false,
      error: `Couldn't reach ${client.host} (${(e as Error).message}).`,
    };
  }

  // 2. is there a Stoat API behind it?
  let apiUrl: string | undefined;
  let root: ApiRoot | undefined;
  for (const candidate of await candidateApiUrls(client)) {
    try {
      const response = await fetchJson(`${candidate}/`);
      if (isApiRoot(response)) {
        apiUrl = candidate;
        root = response;
        break;
      }
    } catch {
      // try the next one
    }
  }

  if (!apiUrl || !root) {
    return {
      ok: false,
      error: `${client.host} is reachable but doesn't appear to be running Stoat.`,
    };
  }

  // 3. does the version match what this app's client expects?
  const official = await getOfficialVersion();
  if (official && majorMinor(official) !== majorMinor(root.revolt)) {
    return {
      ok: false,
      error: `Incompatible version: server runs ${root.revolt}, expected ${majorMinor(official)}.x.`,
    };
  }

  return {
    ok: true,
    clientUrl: client.toString(),
    apiUrl,
    version: root.revolt,
    note: official
      ? undefined
      : "Couldn't compare the version with the official server.",
  };
}
