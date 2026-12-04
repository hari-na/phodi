import type { Metadata } from "next";
import "./globals.css";
import { OnboardingGate } from "@/components/OnboardingGate";
import { AudioControls } from "@/components/AudioControls";

export const metadata: Metadata = {
  title: "Phodi — Indian languages, broken down",
  description:
    "Conversational Kannada (and more) for people who already speak an Indian language. AI-built lessons with Dravidian-aware pedagogy.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="relative min-h-screen bg-ink text-cream antialiased">
        <OnboardingGate>{children}</OnboardingGate>
        {/*
          * Last in the body on purpose: the two toggles this replaces
          * were rendered inside the chapter and so were the first two
          * tab stops on every page, which sent keyboard focus to the
          * bottom-right corner and back on every beat.
          */}
        <AudioControls />
      </body>
    </html>
  );
}
