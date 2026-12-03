/**
 * Speech-to-text proxy for spoken Kannada.
 *
 * The browser records the player saying a line and posts the clip here;
 * this route forwards it to Sarvam's ASR and returns the transcript. It
 * exists so the API key stays on the server - it is the only server-side
 * code in the app, and it holds no state.
 *
 * Without SARVAM_API_KEY set, the route reports itself unavailable and
 * the UI falls back to tapping. Speech is an alternative way to answer,
 * never the only way: no key, no microphone, or a noisy room must all
 * leave the game fully playable.
 */

import { NextResponse } from "next/server";

export const runtime = "nodejs";
/** Sarvam's synchronous endpoint caps a clip at 30 seconds. */
export const maxDuration = 30;

const SARVAM_STT_URL = "https://api.sarvam.ai/speech-to-text";

export async function POST(request: Request) {
  const key = process.env.SARVAM_API_KEY;
  if (!key) {
    return NextResponse.json(
      { error: "unconfigured", message: "Speech input needs SARVAM_API_KEY." },
      { status: 503 }
    );
  }

  let audio: File | null = null;
  let languageCode = "kn-IN";
  try {
    const form = await request.formData();
    const f = form.get("audio");
    if (f instanceof File) audio = f;
    const lang = form.get("language");
    if (typeof lang === "string" && lang) languageCode = lang;
  } catch {
    return NextResponse.json(
      { error: "bad_request", message: "Expected multipart form data." },
      { status: 400 }
    );
  }

  if (!audio || audio.size === 0) {
    return NextResponse.json(
      { error: "bad_request", message: "No audio in the request." },
      { status: 400 }
    );
  }

  const upstream = new FormData();
  // Sarvam reads the extension and content type, so keep whatever the
  // recorder produced (webm/opus in Chrome, mp4 in Safari).
  upstream.append("file", audio, audio.name || "utterance.webm");
  upstream.append("model", "saaras:v4");
  upstream.append("language_code", languageCode);

  try {
    const res = await fetch(SARVAM_STT_URL, {
      method: "POST",
      headers: { "api-subscription-key": key },
      body: upstream,
    });

    const text = await res.text();
    if (!res.ok) {
      // Pass the status through so the client can tell "no quota" from
      // "bad clip", but never echo the upstream body verbatim: it can
      // carry request ids and other noise we have no reason to surface.
      return NextResponse.json(
        { error: "upstream", status: res.status },
        { status: res.status === 429 ? 429 : 502 }
      );
    }

    let transcript = "";
    try {
      const data = JSON.parse(text) as { transcript?: string };
      transcript = data.transcript ?? "";
    } catch {
      return NextResponse.json(
        { error: "upstream", message: "Unreadable response." },
        { status: 502 }
      );
    }

    return NextResponse.json({ transcript });
  } catch {
    return NextResponse.json(
      { error: "network", message: "Could not reach the speech service." },
      { status: 502 }
    );
  }
}

/** Lets the client find out whether speech is available before showing a mic. */
export async function GET() {
  return NextResponse.json({ available: Boolean(process.env.SARVAM_API_KEY) });
}
