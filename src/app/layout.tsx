import type { Metadata } from "next";
import { StudioProvider } from "@/components/providers/StudioProvider";
import "./globals.css";

export const metadata: Metadata = {
  title: "AI Model & Video Studio",
  description:
    "Commercial AI Model Photography (Gemini) & Video Production (Kling) Studio",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="vi" className="dark" suppressHydrationWarning>
      <body className="min-h-screen antialiased">
        <StudioProvider>{children}</StudioProvider>
      </body>
    </html>
  );
}
