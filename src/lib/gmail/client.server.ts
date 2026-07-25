// Minimal Gmail REST client.
//
// SERVER ONLY. Read paths exclusively — there is no method here that modifies,
// sends, deletes, or labels mail, matching the gmail.readonly scope.
//
// Written against fetch rather than googleapis: the deploy target is Cloudflare
// Workers via nitro, where the Node-oriented googleapis client is a poor fit.

const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me";

export interface GmailMessageSummary {
  id: string;
  threadId: string;
}

export interface GmailMessage {
  id: string;
  threadId: string;
  /** Milliseconds since epoch, as reported by Gmail. */
  internalDate: number;
  sender: string;
  subject: string;
  html: string;
  plaintext: string;
}

interface GmailPart {
  mimeType?: string;
  body?: { data?: string; size?: number };
  parts?: GmailPart[];
  headers?: Array<{ name?: string; value?: string }>;
}

async function gmailFetch(path: string, accessToken: string): Promise<unknown> {
  const response = await fetch(`${GMAIL_API}${path}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Gmail API ${path} failed (${response.status}): ${body.slice(0, 500)}`);
  }

  return response.json();
}

/**
 * Lists message ids matching a Gmail search query.
 * `maxResults` caps a single page; we deliberately do not paginate, because at
 * ~2 alerts/day a 50-message page is already ~25 days of backlog.
 */
export async function listMessageIds(
  accessToken: string,
  query: string,
  maxResults = 50,
): Promise<GmailMessageSummary[]> {
  const search = new URLSearchParams({ q: query, maxResults: String(maxResults) });
  const body = (await gmailFetch(`/messages?${search.toString()}`, accessToken)) as {
    messages?: Array<{ id?: string; threadId?: string }>;
  };

  return (body.messages ?? [])
    .filter((message): message is { id: string; threadId: string } => Boolean(message.id))
    .map((message) => ({ id: message.id, threadId: message.threadId ?? message.id }));
}

function decodeBase64Url(data: string): string {
  const normalised = data.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalised.padEnd(Math.ceil(normalised.length / 4) * 4, "="));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  // Internshala emails contain characters like the rupee sign; decode as UTF-8.
  return new TextDecoder("utf-8").decode(bytes);
}

/** Walks the MIME tree collecting the first text/html and text/plain bodies. */
function collectBodies(part: GmailPart, found: { html: string; plaintext: string }): void {
  const data = part.body?.data;
  if (data) {
    if (part.mimeType === "text/html" && !found.html) found.html = decodeBase64Url(data);
    else if (part.mimeType === "text/plain" && !found.plaintext) {
      found.plaintext = decodeBase64Url(data);
    }
  }
  for (const child of part.parts ?? []) collectBodies(child, found);
}

function header(headers: Array<{ name?: string; value?: string }>, name: string): string {
  return headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? "";
}

export async function getMessage(accessToken: string, id: string): Promise<GmailMessage> {
  const body = (await gmailFetch(`/messages/${id}?format=full`, accessToken)) as {
    id?: string;
    threadId?: string;
    internalDate?: string;
    payload?: GmailPart;
  };

  const found = { html: "", plaintext: "" };
  if (body.payload) collectBodies(body.payload, found);

  const headers = body.payload?.headers ?? [];

  return {
    id: body.id ?? id,
    threadId: body.threadId ?? id,
    internalDate: Number(body.internalDate ?? 0),
    sender: header(headers, "From"),
    subject: header(headers, "Subject"),
    html: found.html,
    plaintext: found.plaintext,
  };
}
