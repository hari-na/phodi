/**
 * End-of-day self-reflection - the player's inner monologue.
 *
 * Auto-generated from the chapter's data + the picks the player actually
 * made. Reads like a journal entry: the player's own head-voice, in
 * English, self-aware about register mistakes, regret-flavoured without
 * being self-flagellating.
 *
 * It does NOT quote Kannada inside those sentences. It used to, and the
 * code had to strip the quoted line's own full stop to force it into the
 * middle of an English clause. The Kannada now goes where it can be read:
 * `phraseToLearn`, rendered one panel down with its reading and its gloss.
 *
 * The shape is intentionally:
 *
 *   1. A short reflective opening - overall feel of the day.
 *   2. One specific regret tied to the worst-scoring pick.
 *   3. (Optional) A flag-driven sting - "the ninnu thing with Amma is
 *      going to stick."
 *   4. A "phrase to learn": the exact Kannada the better pick would have
 *      said, with translit + gloss, so the player walks away with one
 *      concrete sentence for next time.
 */

import type { Chapter, PlayerChoiceBeat } from "@/lib/chapters/types";
import type { ChoicePickRecord } from "@/lib/player";

export interface PhraseToLearn {
  native: string;
  translit?: string;
  en: string;
}

export interface Reflection {
  /** 1-3 sentences of inner monologue. Already first-person. */
  lines: string[];
  /** The exact Kannada the player should have said today, if surfaceable. */
  phraseToLearn?: PhraseToLearn;
}

/**
 * Compute the worst pick - the largest delta between what the player
 * picked and the best available choice in the same beat. Returns null
 * if the player picked optimally everywhere.
 */
function worstPick(picks: ChoicePickRecord[]): ChoicePickRecord | null {
  let worst: ChoicePickRecord | null = null;
  for (const p of picks) {
    if (p.pickedIdx === p.bestIdx) continue;
    const delta = p.bestScore - p.pickedScore;
    if (!worst || delta > worst.bestScore - worst.pickedScore) worst = p;
  }
  return worst;
}

/* -------------------------------------------------------------------------- */
/* Flag stings - map an in-world flag to a short reflective sting.            */
/* -------------------------------------------------------------------------- */

/**
 * When a chapter sets a flag, sometimes the player's reflection should
 * acknowledge it as a thing that *stuck*. One fires per day, so the ORDER
 * HERE IS THE PRIORITY and it is deliberate, not alphabetical and not the
 * order the flags happen to arrive in.
 *
 * That used to be a plain object, and the loop below walked the player's
 * own flag list and stopped at the first hit. Which made the best sting in
 * the game unreachable: `walked_away_airport` is set at Day 1 beat 3, and
 * `sounds_like_tourist` is set at beat 1, so the only line in the game
 * that reports a downstream consequence ("twenty minutes in the queue")
 * only ever showed for a player who greeted Ravi correctly and then walked
 * away anyway.
 *
 * Rule of thumb for the order: a flag that names something that HAPPENED
 * to the player outranks one that names how they sounded.
 */
const FLAG_STINGS: { flag: string; sting: string }[] = [
  /* Something happened, or somebody noticed. */
  {
    flag: "walked_away_airport",
    sting:
      "Walked away from the first auto. Twenty minutes in the queue. The next one ran the meter without asking.",
  },
  {
    flag: "amma_noticed_ninnu",
    sting:
      "Called her 'ninnu' at the table. She didn't correct it. That's worse than if she had.",
  },
  {
    flag: "rejected_amma_food",
    sting: "Said I'd eaten. To Amma. The food was already on the table.",
  },
  {
    flag: "anika_called_out",
    sting:
      "She asked whether I'm learning this or performing it, and I have been turning it over since the auto dropped me home without landing anywhere I like.",
  },
  {
    flag: "snapped_at_lokesh",
    sting:
      "Snapped at Lokesh. The man writes down everything that happens in that building, and now he has written down that too.",
  },
  {
    flag: "lokesh_distant",
    sting:
      "Lokesh nodded at the gate and nothing else. A week ago he'd have asked about the flat, the office, the madam.",
  },
  {
    flag: "divya_hostile",
    sting:
      "Divya made up her mind about me in the first ten minutes and spent the rest of the evening being polite. Anika noticed.",
  },
  {
    flag: "underbid_cook",
    sting:
      "Tried to talk her rate down. She didn't argue, she just said the number again and waited, and in the waiting I heard how it had sounded.",
  },
  {
    flag: "refused_cook",
    sting:
      "Said no to Saraswati, who came up because Padma sent her. Eating out again tonight is the least of what that costs.",
  },
  {
    flag: "stuck_with_bad_flat",
    sting:
      "Took the flat with the problems in it. Rangaswamy's commission cleared before the geyser did.",
  },
  {
    flag: "told_temple_auntie_age",
    sting:
      "Gave the auntie my age. Her niece's photo was on my phone before I reached the office.",
  },
  {
    flag: "missed_anika",
    sting:
      "She was right there at the shelf and I let the moment close. Two weeks of Kannada and the one sentence I needed wasn't in it.",
  },
  { flag: "lied", sting: "Lied. Easy at the time. Sitting in my chest since." },
  {
    flag: "anika_remembers_slip",
    sting:
      "She remembers what I said. She brought it up lightly, the way you do when you have been carrying it around.",
  },
  {
    flag: "paid_tourist_rate",
    sting:
      "Paid five hundred for a three-hundred ride. He didn't even pretend to be sorry.",
  },

  /* The Day 29 decision outranks everything else about Day 29. */
  { flag: "chose_leave", sting: "I'm pricing the flight home in my head, aren't I." },
  {
    flag: "chose_stay_anika",
    sting: "Said yes to staying. The lease and the city, both.",
  },
  { flag: "chose_unsure", sting: "Didn't decide. Both feet still in." },
  {
    flag: "told_anika_about_offer",
    sting:
      "Told her about the offer before I had decided anything. That felt like the smallest version of respect I could manage and she took it as more than that.",
  },

  /* Good things that happened. */
  {
    flag: "gave_the_speech",
    sting:
      "Spoke in Kannada in front of fourteen people. Hands shook the whole time. Appa heard it anyway.",
  },
  { flag: "appa_thawed", sting: "Appa laughed. Appa never laughs." },
  {
    flag: "named_the_truth",
    sting:
      "Said the true thing instead of the smooth thing, and for once the room got easier rather than harder.",
  },
  {
    flag: "honest_at_least",
    sting: "Didn't dress it up. Small credit, but it was the only credit going.",
  },
  {
    flag: "deflected_with_grace",
    sting:
      "Got out of that question without anybody losing face, mine included. There is a skill in that and it isn't Kannada.",
  },
  {
    flag: "amma_recovered",
    sting:
      "Whatever I said in there, she let me back in. Coffee was already on the table when I walked in.",
  },
  {
    flag: "advanced_cook_salary",
    sting:
      "Advanced her the month. She didn't thank me twice, which is how I know it mattered.",
  },
  {
    flag: "won_divya",
    sting:
      "Divya says I pass. Coming from her that is close to a reference letter, and Anika's shoulders came down an inch when she said it.",
  },
  {
    flag: "remembered_pongamia",
    sting:
      "Remembered the tree. Of everything I could have kept from that conversation, that was the right thing to keep.",
  },
  {
    flag: "got_the_karaga",
    sting:
      "Stood in that crowd until the flowers went past. Nobody had to explain it to me.",
  },
  {
    flag: "lokesh_on_my_side",
    sting:
      "Lokesh is on my side. In that building that is worth more than the lease is.",
  },
  {
    flag: "brought_gift",
    sting:
      "Took flowers. Amma took them like it cost me something. That bit landed.",
  },
  {
    flag: "invited_padma",
    sting:
      "Asked Padma over. She said after eight, which from 2B counts as a yes.",
  },
  {
    flag: "knew_a_writer",
    sting:
      "Said the right name off a shelf and watched the whole conversation change direction.",
  },
  {
    flag: "anna_regular",
    sting: "Anna nods at me now. The chai is mine without asking.",
  },
  {
    flag: "market_regular",
    sting:
      "The aunty will know my face next Sunday. Small thing. The city is built out of small things.",
  },
  {
    flag: "bought_round_friday",
    sting: "Bought the round. Cheapest Kannada lesson I have paid for yet.",
  },
  {
    flag: "warmth_with_mom",
    sting:
      "Stayed on the phone with Mom until she ran out of things to worry about, which took most of the evening.",
  },
  {
    flag: "thanked_gas_uncle",
    sting:
      "Thanked the depot man properly. He'll pick up next time I call, and in this city that counts as infrastructure.",
  },
  {
    flag: "knew_connection_number",
    sting:
      "Had the connection number ready. A month ago I wouldn't have known there was one.",
  },

  /* How I sounded. Lowest priority: these are about me, not about them. */
  {
    flag: "got_defensive",
    sting:
      "Got defensive. Said the thing that wins the sentence and loses the conversation.",
  },
  {
    flag: "rude_to_anika",
    sting:
      "Was short with her. She let it go, which is not the same as not noticing.",
  },
  {
    flag: "rude_at_market",
    sting: "Was sharp with the aunty over twenty rupees. Twenty rupees.",
  },
  {
    flag: "rude_to_clerk",
    sting:
      "Took it out on the man behind the desk. The booking error wasn't his and he fixed it anyway.",
  },
  {
    flag: "curt_with_lokesh",
    sting: "Walked past Lokesh mid-sentence. Long memory, that one, and a notebook.",
  },
  {
    flag: "curt_with_uncle",
    sting:
      "Was brisk with the uncle. He has been letting out flats since before I was born and he clocked it.",
  },
  {
    flag: "curt_with_broker",
    sting: "Cut Rangaswamy off. Deserved, probably. He is also the one with the keys.",
  },
  {
    flag: "curt_with_gas_uncle",
    sting:
      "Was curt on the phone. Somebody still had to carry a cylinder up three floors in the dark.",
  },
  {
    flag: "ducked_the_eve",
    sting: "Found a reason not to go. The reason was true. It wasn't why.",
  },
  {
    flag: "ducked_the_question",
    sting:
      "Deflected. It worked, and I will get the same question again on a worse day.",
  },
  {
    flag: "skipped_speaking",
    sting: "Let the English carry it. Easier every time, which is the problem.",
  },
  {
    flag: "rolled_over",
    sting:
      "Agreed to the first number. He had three more in his pocket and I will never know what they were.",
  },
  {
    flag: "sounds_like_tourist",
    sting:
      "Sounded like a tourist again. Every time, the same half-second where they decide which language to use on me.",
  },
];


/* -------------------------------------------------------------------------- */
/* Openers - overall vibe of the day, picked by score band.                   */
/* -------------------------------------------------------------------------- */

/**
 * Four lines across thirty days made "Not great. Not embarrassing." the
 * most-read sentence in the game: a player can see it twenty-nine times.
 * Three per band, rotated on the day number, so a run reads as a run.
 */
const OPENERS: Record<"high" | "mid" | "low" | "bad", string[]> = {
  high: [
    "Walked back lighter than I came.",
    "Nobody switched to English on me today.",
    "A good one. The language got out of the way.",
  ],
  mid: [
    "Not great. Not embarrassing.",
    "Got through it. Two sentences I'd take back.",
    "Fine. The kind of fine you only notice later.",
  ],
  low: [
    "Trying. I think they see it.",
    "Still building every sentence in English first.",
    "Hard work, the whole way. They were patient about it.",
  ],
  bad: ["I keep replaying it.", "Long walk back.", "That is not how it went in my head."],
};

function openerForScore(score: number, ceiling: number, day: number): string {
  // No "Day N" label - the scorecard header above already says that.
  // Starting cold with the feeling lands harder.
  const band: keyof typeof OPENERS =
    ceiling <= 0
      ? score >= 12
        ? "high"
        : score >= 6
        ? "mid"
        : score >= 0
        ? "low"
        : "bad"
      : score / ceiling >= 0.9
      ? "high"
      : score / ceiling >= 0.6
      ? "mid"
      : score / ceiling >= 0.25
      ? "low"
      : "bad";
  const set = OPENERS[band];
  return set[Math.abs(day) % set.length];
}

/** Clean days rotate too, for the same reason the openers do. */
const CLEAN_DAY_LINES = [
  "Nothing I said today needed a second try.",
  "Every sentence came out the way I meant it.",
  "Nobody had to wait while I found the word.",
];

/* -------------------------------------------------------------------------- */
/* Regret line - what came out, and how badly it missed.                      */
/* -------------------------------------------------------------------------- */

/**
 * Three registers, not one.
 *
 * Every regret used to end on "Fine. Forgettable." - including the Day 22
 * pick worth fluency -1 / vibes -4, which sits directly above the sting
 * "She didn't correct it. That's worse than if she had." One panel, two
 * verdicts on the same sentence. Band on how far short of the beat's best
 * the pick fell, and on whether it cost points outright.
 */
function regretLine(chapter: Chapter, pick: ChoicePickRecord): {
  line: string;
  phrase?: PhraseToLearn;
} | null {
  const beat = chapter.beats[pick.beatIdx];
  if (!beat || beat.kind !== "choice") return null;
  const cb = beat as PlayerChoiceBeat;
  const yours = cb.choices[pick.pickedIdx];
  const better = cb.choices[pick.bestIdx];
  if (!yours || !better) return null;

  const delta = pick.bestScore - pick.pickedScore;
  const costly = pick.pickedScore < 0;

  if (!better.native) {
    return {
      line: `"${yours.en}" was fine. "${better.en}" would've been better. I keep picking the easier sentence.`,
    };
  }

  const phrase: PhraseToLearn = {
    native: better.native,
    translit: better.translit,
    en: better.en,
  };

  if (costly || delta >= 6) {
    return {
      line: `"${yours.en}". And then the pause while they worked out what to do with that. There was a sentence that would have worked and I had it in my hand.`,
      phrase,
    };
  }
  if (delta >= 3) {
    return {
      line: `I keep going back to it. What came out was "${yours.en}". They understood me. It wasn't the thing I meant to say.`,
      phrase,
    };
  }
  return {
    line: `"${yours.en}" did the job. There was a better one half a step over. Fine. Forgettable.`,
    phrase,
  };
}

/* -------------------------------------------------------------------------- */
/* The synthesiser                                                            */
/* -------------------------------------------------------------------------- */

export function generateReflection({
  chapter,
  picks,
  flags,
  fluency,
  vibes,
  hintCost,
}: {
  chapter: Chapter;
  picks: ChoicePickRecord[];
  flags: string[];
  fluency: number;
  vibes: number;
  hintCost: number;
}): Reflection {
  const lines: string[] = [];
  const score = fluency + vibes - hintCost;

  const ceiling = picks.reduce((sum, p) => sum + p.bestScore, 0);
  lines.push(openerForScore(score, ceiling, chapter.day));

  let phraseToLearn: PhraseToLearn | undefined;
  const worst = worstPick(picks);
  if (worst) {
    const regret = regretLine(chapter, worst);
    if (regret) {
      lines.push(regret.line);
      phraseToLearn = regret.phrase;
    }
  } else if (picks.length > 0) {
    // Player picked optimally everywhere. Let them feel it - without
    // claiming it is new, which was false on the first clean day (no
    // history to contrast with) and false on every one after it.
    lines.push(CLEAN_DAY_LINES[Math.abs(chapter.day) % CLEAN_DAY_LINES.length]);
  }

  // One sting, the heaviest the day earned. See FLAG_STINGS on why this
  // walks the declared order and not the player's flag list.
  const held = new Set(flags);
  for (const { flag, sting } of FLAG_STINGS) {
    if (held.has(flag)) {
      lines.push(sting);
      break;
    }
  }

  return { lines, phraseToLearn };
}
