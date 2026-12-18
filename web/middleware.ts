import { NextRequest, NextResponse } from 'next/server';
import type { WidgetConfig } from '@/lib/api/widget';

export async function middleware(request: NextRequest) {
    if (request.nextUrl.searchParams.get('presentation') !== 'widget') return NextResponse.next();

    const appId = request.nextUrl.pathname.split('/').filter(Boolean).at(-1) ?? '';
    const response = NextResponse.next();
    let ancestors = "'self'";
    try {
        if (/^[\w-]{1,128}$/.test(appId)) {
            const backend = process.env.SENTIO_WIDGET_BACKEND_URL || 'http://127.0.0.1:8880';
            const configUrl = new URL('/adh/widget/v0/' + appId + '/config', backend);
            const config = await fetch(configUrl, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
            if (config.ok) {
                const { widget } = await config.json() as WidgetConfig;
                const origins = widget.allowed_origins.filter((value) => {
                    try {
                        const url = new URL(value);
                        return url.origin === value && ['https:', 'http:'].includes(url.protocol);
                    } catch {
                        return false;
                    }
                });
                ancestors = origins.length ? origins.join(' ') : "'none'";
            }
        }
    } catch {
        // A temporary backend failure leaves the same-origin retry screen available.
    }

    response.headers.set('Content-Security-Policy', 'frame-ancestors ' + ancestors);
    response.headers.set('Cache-Control', 'no-store');
    return response;
}

export const config = { matcher: '/sentio/:appId' };
