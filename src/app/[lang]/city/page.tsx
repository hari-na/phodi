import { notFound } from "next/navigation";
import { CityCanvas } from "@/components/CityCanvas";
import { getCourse } from "@/lib/content";
import type { LanguageCode } from "@/lib/types";
import type { MapDoc } from "@/game/types";
import indiranagar from "@content/kn/maps/indiranagar.json";

export default async function CityPage({
  params,
}: {
  params: Promise<{ lang: string }>;
}) {
  const { lang } = await params;
  const course = getCourse(lang as LanguageCode);
  if (!course) notFound();

  return (
    <CityCanvas doc={indiranagar as unknown as MapDoc} langCode={lang} />
  );
}
