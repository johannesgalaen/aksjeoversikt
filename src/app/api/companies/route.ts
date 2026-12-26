import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { loadCompaniesOverview } from '@/lib/loader';
import { addCompanyInputSchema } from '@/lib/schemas';
import { addCompany } from '@/lib/storage';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(): Promise<NextResponse> {
  try {
    const payload = await loadCompaniesOverview();
    return NextResponse.json(payload);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const body: unknown = await request.json();
    const parsed = addCompanyInputSchema.parse(body);
    const bundle = await addCompany(parsed);
    return NextResponse.json(
      {
        ticker: bundle.company.ticker,
        ...bundle,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
