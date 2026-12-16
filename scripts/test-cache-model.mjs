import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const bundle = await build({
    absWorkingDir: fileURLToPath(new URL("../", import.meta.url)),
    entryPoints: ["src/cacheModel.ts"],
    bundle: true, write: false, format: "esm", platform: "neutral", target: "es2020",
});
const { formatBytes, gamesLabel, summary, sortGames, nameList, segments } = await import(
    `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`
);

function game(appid, group, bytes) {
    return { appid, group, bytes, name: `Game ${appid}`, is_not_steam_cloud_supported: false };
}

test("formatBytes rounds binary units to two decimals and caps at TB", () => {
    assert.equal(formatBytes(0), "0 B");
    assert.equal(formatBytes(512), "512 B");
    assert.equal(formatBytes(1024), "1 KB");
    assert.equal(formatBytes(1536), "1.5 KB");
    assert.equal(formatBytes(4739563), "4.52 MB");
    assert.equal(formatBytes(1024 ** 5 * 2), "2048 TB");
});

test("gamesLabel uses the singular only for one game", () => {
    assert.equal(gamesLabel(1), "1 game");
    assert.equal(gamesLabel(0), "0 games");
    assert.equal(gamesLabel(25), "25 games");
});

test("summary shows the row's empty label or the game count and total size", () => {
    assert.equal(summary([], "None"), "None");
    assert.equal(summary([], "None selected"), "None selected");
    const games = [game("1", "installed", 1024), game("2", "shortcut", 2048)];
    assert.equal(summary(games, "None"), "2 games · 3 KB");
});

test("nameList shows at most five names, then how many more", () => {
    const games = ["1", "2", "3", "4", "5", "6", "7"].map(id => game(id, "installed", 1));
    assert.equal(nameList(games.slice(0, 1)), "Game 1");
    assert.equal(nameList(games.slice(0, 5)), "Game 1, Game 2, Game 3, Game 4, Game 5");
    assert.equal(nameList(games), "Game 1, Game 2, Game 3, Game 4, Game 5, and 2 more");
});

test("sortGames groups by install status, largest first, keeping ties and the input intact", () => {
    const shortcut = game("1", "shortcut", 8192);
    const small = game("2", "installed", 512);
    const missing = game("3", "uninstalled", 4096);
    const first = game("5", "installed", 1024);
    const second = game("4", "installed", 1024);
    const games = [shortcut, small, missing, first, second];
    const sorted = sortGames(games);
    assert.notEqual(sorted, games);
    assert.deepEqual(sorted, [first, second, small, missing, shortcut]);
    assert.deepEqual(sortGames(games, "status"), sorted);
    assert.deepEqual(sortGames(games, "status", true), [shortcut, missing, small, second, first]);
    assert.deepEqual(games, [shortcut, small, missing, first, second]);
});

test("sortGames orders by size across groups and reverses ties with the final order", () => {
    const small = game("1", "installed", 1);
    const first = game("3", "shortcut", 2);
    const second = game("2", "installed", 2);
    const games = [small, first, second];
    const sorted = sortGames(games, "size");
    assert.notEqual(sorted, games);
    assert.deepEqual(sorted, [first, second, small]);
    assert.deepEqual(sortGames(games, "size", true), [small, second, first]);
    assert.deepEqual(games, [small, first, second]);
});

test("sortGames compares names A–Z, keeping input order across case and accent differences", () => {
    const first = game("Écho", "shortcut", 1);
    const second = game("echo", "installed", 3);
    const alpha = game("Alpha", "uninstalled", 2);
    const games = [first, alpha, second];
    const sorted = sortGames(games, "name");
    assert.notEqual(sorted, games);
    assert.deepEqual(sorted, [alpha, first, second]);
    assert.deepEqual(sortGames(games, "name", true), [second, first, alpha]);
    assert.deepEqual(games, [first, alpha, second]);
});

test("segments lists small libraries by size without an Other segment", () => {
    assert.deepEqual(segments([]), []);
    const games = [game("1", "installed", 1), game("2", "shortcut", 3), game("3", "uninstalled", 2)];
    assert.deepEqual(segments(games), [
        { name: "Game 2", bytes: 3, other: false },
        { name: "Game 3", bytes: 2, other: false },
        { name: "Game 1", bytes: 1, other: false },
    ]);
});

test("segments keeps the first five largest games and combines the rest without reordering input", () => {
    const games = [1, 4, 8, 7, 6, 5, 4, 2].map((bytes, i) => game(String(i), "installed", bytes));
    const original = games.map(g => ({ ...g }));
    assert.deepEqual(segments(games), [
        { name: "Game 2", bytes: 8, other: false },
        { name: "Game 3", bytes: 7, other: false },
        { name: "Game 4", bytes: 6, other: false },
        { name: "Game 5", bytes: 5, other: false },
        { name: "Game 1", bytes: 4, other: false },
        { name: "Other", bytes: 7, other: true },
    ]);
    assert.deepEqual(games, original);
});

test("segments skips zero-byte games and omits a zero-byte remainder", () => {
    const games = [game("1", "installed", 0), game("2", "installed", 4)];
    const expected = [{ name: "Game 2", bytes: 4, other: false }];
    assert.deepEqual(segments(games), expected);
    assert.deepEqual(segments(games, 1), expected);
    assert.deepEqual(segments(games, 0), [{ name: "Other", bytes: 4, other: true }]);
});
