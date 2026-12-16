export type Group = "installed" | "uninstalled" | "shortcut";
export type SortKey = "size" | "name" | "status";

export interface Game {
  appid: string;
  bytes: number;
  name: string;
  art: string[];
  group: Group;
  is_not_steam_cloud_supported: boolean;
}

const units = ["B", "KB", "MB", "GB", "TB"];
const groupOrder: Record<Group, number> = { installed: 0, uninstalled: 1, shortcut: 2 };

export function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${Math.round((bytes / 1024 ** i) * 100) / 100} ${units[i]}`;
}

export function gamesLabel(n: number): string {
  return `${n} ${n === 1 ? "game" : "games"}`;
}

export function summary(games: readonly Game[], empty: string): string {
  if (!games.length) return empty;
  const total = games.reduce((sum, game) => sum + game.bytes, 0);
  return `${gamesLabel(games.length)} · ${formatBytes(total)}`;
}

// A long list would push the rest of a dialog off the screen, so show only the first names.
export function nameList(games: readonly Game[], max = 5): string {
  const names = games.slice(0, max).map(game => game.name).join(", ");
  return games.length > max ? `${names}, and ${games.length - max} more` : names;
}

export function sortGames(games: readonly Game[], key: SortKey = "status", reverse = false): Game[] {
  const sorted = [...games].sort((a, b) => {
    if (key === "name") return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    if (key === "status" && a.group !== b.group) return groupOrder[a.group] - groupOrder[b.group];
    return b.bytes - a.bytes;
  });
  return reverse ? sorted.reverse() : sorted;
}

export function segments(games: readonly Game[], top = 5): { name: string; bytes: number; other: boolean }[] {
  const result = [];
  let rest = 0;
  for (const { name, bytes } of sortGames(games, "size")) {
    if (!bytes) break;
    if (result.length < top) result.push({ name, bytes, other: false });
    else rest += bytes;
  }
  if (rest > 0) result.push({ name: "Other", bytes: rest, other: true });
  return result;
}
