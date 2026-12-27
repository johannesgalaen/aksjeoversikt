import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { sanitizeTicker } from '@/lib/data-dir';
import { thesisAiAssistInputSchema } from '@/lib/schemas';
import { NotFoundError, readCompany } from '@/lib/storage';
import { computeSimpleLineDiff } from '@/lib/thesis-markdown';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

interface RouteContext {
  params: Promise<{ ticker: string }>;
}

export function getAiAssistAvailability(): {
  enabled: boolean;
  provider: 'gemini' | null;
} {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (key && key.length > 0) {
    return { enabled: true, provider: 'gemini' };
  }
  return { enabled: false, provider: null };
}

export async function GET(): Promise<NextResponse> {
  return NextResponse.json(getAiAssistAvailability());
}

interface GeminiResponsePayload {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
}

export async function POST(
  request: NextRequest,
  context: RouteContext
): Promise<NextResponse> {
  try {
    const { enabled } = getAiAssistAvailability();
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!enabled || !apiKey) {
      return NextResponse.json(
        {
          error:
            'AI-skuffen er deaktivert fordi GEMINI_API_KEY ikke er satt i lokal .env.local.',
        },
        { status: 503 }
      );
    }

    const { ticker: rawTicker } = await context.params;
    const ticker = sanitizeTicker(decodeURIComponent(rawTicker));
    const company = await readCompany(ticker);
    if (!company) {
      throw new NotFoundError(`Fant ikke selskap "${ticker}".`);
    }

    const body: unknown = await request.json();
    const parsed = thesisAiAssistInputSchema.parse(body);

    const systemPrompt = [
      `Du er en presis norsk investeringsanalytiker som hjelper brukeren med å flette inn nye notater, tabeller eller observasjoner i investeringstesen for ${company.name} (${ticker}).`,
      'Regler:',
      '- Bevar eksisterende tekst, tabeller, ./assets/...-bildelenker og struktur med mindre instruksjonen spesifikt ber om å endre noe.',
      '- Returner KUN gyldig JSON på formen {"summary": "kort 1-2 setningers norsk oppsummering av endringen", "proposedMarkdown": "komplett oppdatert Markdown-kropp uten YAML frontmatter"}.',
      '- Ikke inkluder kodeblokker rundt JSON-svaret.',
    ].join('\n');

    const userTextParts = [
      `Instruksjon: ${parsed.instruction}`,
      parsed.snippet ? `\nNy tekstsnutt/notat som skal flettes inn:\n${parsed.snippet}` : '',
      `\nNåværende Markdown-dokument:\n${parsed.currentMarkdown}`,
    ].filter(Boolean);

    const parts: Array<
      | { text: string }
      | { inline_data: { mime_type: string; data: string } }
    > = [{ text: `${systemPrompt}\n\n${userTextParts.join('\n')}` }];

    if (parsed.imageBase64) {
      const cleanedBase64 = parsed.imageBase64.replace(/^data:image\/[a-z]+;base64,/i, '');
      parts.push({
        inline_data: {
          mime_type: parsed.imageMimeType ?? 'image/png',
          data: cleanedBase64,
        },
      });
    }

    const model = process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash';
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: 'application/json',
        },
      }),
      signal: AbortSignal.timeout(20000),
    });

    if (!response.ok) {
      return NextResponse.json(
        { error: `Gemini API returnerte status ${response.status}.` },
        { status: 502 }
      );
    }

    const json = (await response.json()) as GeminiResponsePayload;
    const rawText = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? '';
    if (!rawText) {
      return NextResponse.json(
        { error: 'Mottok tomt svar fra AI-tjenesten.' },
        { status: 502 }
      );
    }

    let proposedMarkdown = parsed.currentMarkdown;
    let summary = 'Foreslått oppdatering klar for gjennomgang.';

    try {
      const cleanedJson = rawText
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/```$/i, '')
        .trim();
      const parsedReply = JSON.parse(cleanedJson) as {
        proposedMarkdown?: unknown;
        summary?: unknown;
      };
      if (typeof parsedReply.proposedMarkdown === 'string' && parsedReply.proposedMarkdown.trim()) {
        proposedMarkdown = parsedReply.proposedMarkdown.trim();
      }
      if (typeof parsedReply.summary === 'string' && parsedReply.summary.trim()) {
        summary = parsedReply.summary.trim();
      }
    } catch {
      // Fallback: treat raw text as proposed markdown
      proposedMarkdown = rawText;
    }

    const diffLines = computeSimpleLineDiff(parsed.currentMarkdown.trim(), proposedMarkdown);

    // IMPORTANT: Never auto-saves to disk! User must explicitly review and approve.
    return NextResponse.json({
      proposedMarkdown,
      summary,
      diffLines,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
