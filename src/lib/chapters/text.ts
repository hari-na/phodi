/**
 * Chapter copy uses tokens for the player's chosen name so one authored
 * line reads correctly for everyone. Shared by the full-page reader and
 * the in-world dialogue box.
 */
export function withName(text: string, name: string): string {
  return text
    .replaceAll("[your name]", name)
    .replaceAll("[you]", name)
    .replaceAll("{name}", name);
}

/**
 * The stage direction to show for an NPC line, given what the run is
 * carrying.
 *
 * `beat` alone could not tell whether the player had just charmed the
 * clerk or grunted at her, so Day 2 congratulated a shrug with "the
 * smile reaches her eyes this time". `beatIf` entries are checked in
 * authored order and the first match wins, which makes the order the
 * priority; `beat` is the fallback and stays the common case.
 */
export function stageDirection(
  line: { beat?: string; beatIf?: { flag: string; text: string }[] },
  flags: Iterable<string>
): string | undefined {
  if (line.beatIf?.length) {
    const held = flags instanceof Set ? flags : new Set(flags);
    for (const { flag, text } of line.beatIf) {
      if (held.has(flag)) return text;
    }
  }
  return line.beat;
}
