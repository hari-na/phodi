/**
 * Human-readable glosses for narrative flags.
 *
 * Flags are internal slugs - `amma_noticed_ninnu`, `stuck_with_bad_flat` -
 * and the scorecard used to print them raw, which read like a debug panel
 * had been left in the shipped build and told the player nothing they
 * could act on. These are the same facts in the game's own voice: short,
 * past tense, no scoring language.
 *
 * A flag with no gloss here is hidden rather than printed as a slug, so
 * adding content never leaks a variable name onto the screen. `glossFlags`
 * is the only thing the UI should call.
 */

const FLAG_LABELS: Record<string, string> = {
  /* Day 1-2: arrival */
  sounds_like_tourist: "Sounded like a tourist",
  paid_tourist_rate: "Paid the tourist fare",
  walked_away_airport: "Walked away from the first auto",
  skipped_speaking: "Let the phone do the talking",
  rude_to_clerk: "Short with the desk clerk",

  /* Day 3: the chai stall */
  told_anna_engineer: "Told Anna what you do",
  anna_regular: "Promised Anna you'd be back",

  /* Day 4-7: finding a flat */
  curt_with_broker: "Curt with the broker",
  probed_specifics: "Made the broker be specific",
  didnt_negotiate_on_call: "Agreed before seeing the place",
  scheduled_viewing: "Set the viewing yourself",
  asked_for_options: "Asked to see more than one flat",
  noticed_problems: "Named the faults out loud",
  rolled_over: "Let the bad flat pass",
  walked_first_flat: "Turned down the first flat",
  stuck_with_bad_flat: "Took the flat with the faults",
  curt_with_uncle: "Curt with the owner",
  negotiated_with_uncle: "Talked the advance down",
  accepted_uncles_terms: "Took the owner's terms",
  asked_rent_discount: "Asked for a rent cut",
  signed_clean: "Signed without haggling",
  got_the_flat: "Got the flat",

  /* Day 8-9: the building */
  curt_with_lokesh: "Curt with Lokesh",
  told_lokesh_startup: "Told Lokesh about the job",
  invited_padma: "Invited Padma over",

  /* Day 10-14: the neighborhood */
  bargained: "Bargained at the market",
  rude_at_market: "Rude to the vendor aunty",
  first_market_buy: "First market haul",
  market_regular: "Became a Sunday regular",
  bought_round_friday: "Owe the team a round",
  asked_about_eeshwari: "Asked how to get on Eeshwari's team",
  underbid_cook: "Tried to underpay Saraswati",
  hired_cook: "Hired Saraswati",
  curt_with_gas_uncle: "Curt at the gas agency",
  knew_connection_number: "Had the connection details ready",
  thanked_gas_uncle: "Thanked the gas uncle properly",

  /* Day 16-17: Anika */
  rude_to_anika: "Snapped at Anika",
  knew_a_writer: "Knew a Kannada writer by name",
  met_anika: "Said yes to coffee",
  missed_anika: "Let the coffee go",
  anika_remembers_slip: "Caught yourself calling her 'boss'",
  anika_called_out: "Admitted you're short on friends",

  /* Day 18-20: the building, again */
  snapped_at_lokesh: "Snapped at Lokesh",
  lokesh_on_my_side: "Lokesh is on your side",
  lokesh_distant: "Lokesh keeps his distance now",
  got_the_karaga: "Understood what the Karaga was",
  advanced_cook_salary: "Advanced Saraswati the fees",
  refused_cook: "Refused Saraswati the fees",

  /* Day 21-24: her family, your family */
  brought_gift: "Took flowers to Amma",
  rejected_amma_food: "Turned down Amma's food",
  amma_noticed_ninnu: "Used 'ninnu' with Amma",
  warmth_with_mom: "Was warm with your mother",
  shared_about_cook: "Told your mother about the flat",
  told_mom_about_anika: "Told your mother about Anika",
  told_temple_auntie_age: "Gave the temple auntie your age",
  deflected_with_grace: "Deflected the temple auntie kindly",

  /* Day 25-27: the hard part */
  won_divya: "Won Divya over",
  divya_hostile: "Divya isn't convinced",
  named_the_truth: "Told Anika the whole truth",
  got_defensive: "Got defensive with Anika",
  lied: "Lied to Anika",
  asked_for_real_talk: "Asked Anika for a real conversation",
  honest_at_least: "Said you didn't know, honestly",
  ducked_the_question: "Ducked Anika's question",
  remembered_pongamia: "Remembered the tree",
  amma_recovered: "Amma let you back in",
  appa_thawed: "Appa laughed",

  /* Day 28-30: the ending */
  gave_the_speech: "Gave the Ugadi speech in Kannada",
  told_anika_about_offer: "Told Anika about the offer",
  ducked_the_eve: "Changed the subject on the terrace",
  promised_decision: "Promised Anika an answer",
  chose_stay_anika: "Chose to stay",
  chose_unsure: "Asked for more time",
  chose_leave: "Took the offer and left",
};

/**
 * Turn a list of flags into display strings, dropping any without a
 * gloss and any duplicates (several options in one chapter can set the
 * same flag).
 */
export function glossFlags(flags: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const f of flags) {
    const label = FLAG_LABELS[f];
    if (!label || seen.has(label)) continue;
    seen.add(label);
    out.push(label);
  }
  return out;
}
