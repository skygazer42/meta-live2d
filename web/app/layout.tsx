import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getMessages } from 'next-intl/server';
import {Providers} from "./providers";
import type { Metadata } from 'next';
import "@/styles/globals.css";
import "@/styles/widget.css";
// export const dynamic = 'error'

export const metadata: Metadata = {
  title: 'skygazer42',
  icons: {
    icon: '/meta-live2d/favicon.ico',
  },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {

  const locale = await getLocale();
  const messages = await getMessages();

  return (
    <html lang={locale} className='dark'>
      <body className="font-sans">
        <NextIntlClientProvider messages={messages}>
          <Providers>
            <main>
              {children}
            </main>
          </Providers>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
