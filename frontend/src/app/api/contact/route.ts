import { NextRequest, NextResponse } from 'next/server';
import { Resend } from 'resend';
import {
  clientIp,
  createDailyBudget,
  createDailyShares,
  createRateLimiter,
  escapeHtml,
  originAllowed,
  readBody,
} from '@/lib/request-guard';

/* ─────────────────────────────────────────────────────────────────────────────
   /api/contact  — server-side contact form handler (Resend)
   
   Required environment variable:
     RESEND_API_KEY  — your Resend API key
   
   Optional:
     CONTACT_TO_EMAIL  — recipient address (defaults to maintainer email below)
───────────────────────────────────────────────────────────────────────────── */

const CONTACT_EMAIL = process.env.CONTACT_TO_EMAIL ?? 'richiechristiandeguzman11@gmail.com';

interface ContactPayload {
  name: string;
  email: string;
  topic: string;
  message: string;
}

/** Basic server-side sanitisation */
function sanitise(str: unknown, maxLen: number): string {
  if (typeof str !== 'string') return '';
  return str.trim().slice(0, maxLen);
}

function singleLine(str: string): string {
  return str.replace(/[\u0000-\u001f\u007f]+/g, ' ');
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

const withinLimit = createRateLimiter(5, 60_000);
// Keeps one sender from flooding the inbox or using up the email quota.
const takeShare = createDailyShares(() => 5);
const takeBudget = createDailyBudget(() => 80);
const MAX_BODY_BYTES = 20_000;

export async function POST(req: NextRequest) {
  // ── Rate limit ──────────────────────────────────────────────────────────
  if (!originAllowed(req)) {
    return NextResponse.json({ error: 'Origin not allowed.' }, { status: 403 });
  }
  if (!withinLimit(clientIp(req))) {
    return NextResponse.json(
      { error: 'Too many requests. Please wait a minute and try again.' },
      { status: 429 },
    );
  }

  // ── Parse & validate ────────────────────────────────────────────────────
  let body: unknown;
  try {
    const bytes = await readBody(req, MAX_BODY_BYTES);
    if (!bytes) return NextResponse.json({ error: 'Message is too long.' }, { status: 413 });
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  if (typeof body !== 'object' || body === null) {
    return NextResponse.json({ error: 'Invalid payload.' }, { status: 400 });
  }

  const raw = body as Record<string, unknown>;

  // Honeypot: hidden from people, filled in by bots. Pretend it worked.
  if (raw.website) return NextResponse.json({ ok: true });

  const payload: ContactPayload = {
    // Single-line fields: control characters could otherwise break the subject.
    name: singleLine(sanitise(raw.name, 100)),
    email: sanitise(raw.email, 254),
    topic: singleLine(sanitise(raw.topic, 80)),
    message: sanitise(raw.message, 3000),
  };

  if (!payload.name || payload.name.length < 2) {
    return NextResponse.json({ error: 'Name must be at least 2 characters.' }, { status: 422 });
  }
  if (!isValidEmail(payload.email)) {
    return NextResponse.json({ error: 'Please enter a valid email address.' }, { status: 422 });
  }
  if (!payload.topic) {
    return NextResponse.json({ error: 'Please select a topic.' }, { status: 422 });
  }
  if (!payload.message || payload.message.length < 20) {
    return NextResponse.json(
      { error: 'Message must be at least 20 characters.' },
      { status: 422 },
    );
  }

  // ── Send via Resend ─────────────────────────────────────────────────────
  if (!process.env.RESEND_API_KEY) {
    console.error('[contact-form] RESEND_API_KEY is not set');
    return NextResponse.json(
      { error: 'Email service is not configured. Please try again later.' },
      { status: 503 },
    );
  }

  if (!takeShare(clientIp(req), 1) || !takeBudget(1)) {
    return NextResponse.json(
      { error: 'The form has reached its limit for today. Please try again tomorrow.' },
      { status: 429 },
    );
  }

  const resend = new Resend(process.env.RESEND_API_KEY);

  // Every field is attacker-controlled; escape before interpolating into HTML.
  const html = {
    name: escapeHtml(payload.name),
    email: escapeHtml(payload.email),
    topic: escapeHtml(payload.topic),
    message: escapeHtml(payload.message),
  };

  const { error } = await resend.emails.send({
    from: 'dMessage Contact <onboarding@resend.dev>',
    to: CONTACT_EMAIL,
    replyTo: payload.email,
    subject: `[dMessage] ${payload.topic} — from ${payload.name}`,
    html: `
      <div style="font-family:monospace;max-width:600px;margin:0 auto;padding:24px;background:#0d0d0d;color:#e5e5e5;border:2px solid #333;">
        <div style="display:flex;align-items:center;gap:12px;margin-bottom:24px;">
          <div style="width:16px;height:16px;background:#00ff88;flex-shrink:0;"></div>
          <strong style="font-size:18px;letter-spacing:-0.02em;">dMessage — Contact Form</strong>
        </div>

        <table style="width:100%;border-collapse:collapse;margin-bottom:24px;">
          <tr>
            <td style="padding:8px 12px;background:#1a1a1a;color:#888;font-size:11px;text-transform:uppercase;letter-spacing:0.2em;border:1px solid #333;width:120px;">Name</td>
            <td style="padding:8px 12px;background:#111;font-size:13px;border:1px solid #333;">${html.name}</td>
          </tr>
          <tr>
            <td style="padding:8px 12px;background:#1a1a1a;color:#888;font-size:11px;text-transform:uppercase;letter-spacing:0.2em;border:1px solid #333;">Email</td>
            <td style="padding:8px 12px;background:#111;font-size:13px;border:1px solid #333;"><a href="mailto:${html.email}" style="color:#00ff88;">${html.email}</a></td>
          </tr>
          <tr>
            <td style="padding:8px 12px;background:#1a1a1a;color:#888;font-size:11px;text-transform:uppercase;letter-spacing:0.2em;border:1px solid #333;">Topic</td>
            <td style="padding:8px 12px;background:#111;font-size:13px;border:1px solid #333;">${html.topic}</td>
          </tr>
        </table>

        <div style="background:#111;border:1px solid #333;padding:16px;">
          <p style="margin:0 0 8px;color:#888;font-size:11px;text-transform:uppercase;letter-spacing:0.2em;">Message</p>
          <p style="margin:0;font-size:13px;line-height:1.7;white-space:pre-wrap;">${html.message}</p>
        </div>

        <p style="margin-top:24px;font-size:10px;color:#555;text-transform:uppercase;letter-spacing:0.2em;">
          Sent via dmessage.vercel.app · Reply-To is set to the sender's email
        </p>
      </div>
    `,
    text: `dMessage Contact Form\n\nName: ${payload.name}\nEmail: ${payload.email}\nTopic: ${payload.topic}\n\n${payload.message}\n\n---\nSent via dmessage.vercel.app`,
  });

  if (error) {
    console.error('[contact-form] Resend error:', error);
    return NextResponse.json(
      { error: 'Failed to send message. Please try again later.' },
      { status: 502 },
    );
  }

  return NextResponse.json({ ok: true }, { status: 200 });
}
