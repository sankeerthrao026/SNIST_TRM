import { NextRequest, NextResponse } from 'next/server';
import { generateBusinessAnalysis } from '@/lib/ai/provider';
import { extractForwardAuthHeaders } from '@/lib/api/forward-headers';
import { resolveReplyLanguage } from '@/lib/voice/detect-language';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { location, category, marginCapital, language, userQuery, history } = body;

    if (!location || !category) {
      return NextResponse.json(
        { error: 'Location and Category are required' },
        { status: 400 }
      );
    }

    const queryText = typeof userQuery === 'string' ? userQuery : undefined;
    const replyLang = resolveReplyLanguage(queryText, language);

    const result = await generateBusinessAnalysis({
      location,
      category,
      marginCapital: Number(marginCapital) || 100000,
      language: replyLang,
      userQuery: queryText,
      history: Array.isArray(history) ? history : undefined,
      forwardHeaders: extractForwardAuthHeaders(request.headers),
    });

    return NextResponse.json(result);
  } catch (error: any) {
    console.error('API Error /api/ai/business-advisor:', error);
    return NextResponse.json(
      {
        error: 'AI advisory is temporarily unavailable. Financial calculations remain available.',
        details: error?.message,
      },
      { status: 500 }
    );
  }
}
