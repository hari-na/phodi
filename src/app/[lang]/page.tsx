import Link from "next/link";
import { notFound } from "next/navigation";
import { getCourse } from "@/lib/content";
import { getAllChapters } from "@/lib/chapters/content";
import type { LanguageCode } from "@/lib/types";
import { CourseClient } from "@/components/CourseClient";
import indiranagar from "@content/kn/maps/indiranagar.json";

/**
 * Which days the street actually has someone standing on it.
 *
 * The map carries givers for five of the thirty days, and the course
 * page used to offer "Walk Indiranagar instead" as a peer of "Enter the
 * day" on all thirty - so a player who preferred the city met a dead
 * end on Day 2, then 4, 5, 6, 7, 10, 11 and so on, each time only after
 * walking there. Read it off the map rather than hard-coding it, so
 * adding a giver fixes the card for free.
 */
const CITY_DAYS: number[] = (indiranagar.entities ?? [])
  .map((e) => (e as { day?: number }).day)
  .filter((d): d is number => typeof d === "number");

const VALID: LanguageCode[] = ["kn"];

/**
 * Course landing page.
 *
 * The chapter index is no longer a chapter picker — it's a linear progression
 * gate. We fetch the static course + chapter data here (server-side), then
 * defer all the "which day are you on" logic to <CourseClient>, which reads
 * RunState from localStorage and renders the right CTA.
 */
export default async function CoursePage({
  params,
}: {
  params: Promise<{ lang: string }>;
}) {
  const { lang } = await params;
  if (!VALID.includes(lang as LanguageCode)) notFound();
  const course = getCourse(lang as LanguageCode);
  if (!course) notFound();
  const chapters = getAllChapters(lang as LanguageCode);

  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <Link
        href="/"
        className="text-xs uppercase tracking-[0.2em] text-cream-dim hover:text-accent"
      >
        ← Phodi
      </Link>

      <div className="mt-8 mb-12">
        <p className="font-kn text-sm text-accent">{course.nameNative}</p>
        <h1 className="serif mt-2 text-5xl text-cream">{course.name}</h1>
        <p className="mt-4 max-w-md text-cream-muted">{course.description}</p>
      </div>

      <CourseClient
        course={course}
        chapters={chapters}
        cityDays={CITY_DAYS}
      />
    </main>
  );
}
