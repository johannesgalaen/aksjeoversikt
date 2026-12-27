import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { ConflictError, NotFoundError, ValidationError } from './storage';

export function handleApiError(err: unknown): NextResponse {
  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        error: 'Ugyldig forespørsel',
        details: err.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
      { status: 400 }
    );
  }

  if (err instanceof ValidationError) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }

  if (err instanceof ConflictError) {
    return NextResponse.json({ error: err.message }, { status: 409 });
  }

  if (err instanceof NotFoundError) {
    return NextResponse.json({ error: err.message }, { status: 404 });
  }

  if (err instanceof Error) {
    if (
      err.message.startsWith('Ugyldig ticker') ||
      err.message.startsWith('Ugyldig kvartalsperiode') ||
      err.message.startsWith('Ugyldig filnavn') ||
      err.message.startsWith('Ugyldig filtype') ||
      err.message.startsWith('Ulovlig filsti')
    ) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    return NextResponse.json({ error: err.message }, { status: 500 });
  }

  return NextResponse.json({ error: 'Ukjent intern feil' }, { status: 500 });
}
