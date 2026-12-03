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
