import type { Metadata } from "next";
import "../index.css";

export const metadata: Metadata = {
  title: "VibeCast Room",
  description: "Sync video, chat, and video-call together in one room",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
