# Storage Cleaner (Rust) (Decky Loader Plugin)

Storage Cleaner (Rust) shows how much space each game's **shader cache** and **compatibility data** use on your Steam Deck, and lets you clear them. This can free a lot of the "Other" storage that Steam shows.

- **Shader cache** is graphics data that a game builds the first time it runs. If you delete it, Steam builds it again, so the game can stutter a little the next time you play it.
- **Compatibility data** is the Windows environment (Proton "prefix") that Steam makes for each Windows game. If you delete it, Steam makes it again. **Some games keep their save files here.** If a game does not use Steam Cloud saves, deleting its compatibility data can delete your saves. The plugin marks these games with "⚠ Steam Cloud sync unconfirmed".

It started as a port of Matt Carlucci's [Storage Cleaner](https://github.com/mcarlucci/decky-storage-cleaner) with a fast native backend. It works with the standard [Decky Loader](https://decky.xyz/) and with the Rust edition of Decky Loader. It is a separate plugin: if you have the original Storage Cleaner, uninstall it first so that you do not have two copies.

Since version 0.2.0 it is its own project (a "hard fork"): it gets its own updates and new features, and changes to the original plugin are not copied over. Thanks to Matt Carlucci for the original plugin.

<p>
  <img src="assets/Screenshot-1.png" alt="Shader Cache section: the description, the three Clear rows, and the usage bar with its legend" width="32%">
  <img src="assets/Screenshot-2.png" alt="Shader cache items sorted by Size on Disk, with one game selected and the X Clear Selected button hint" width="32%">
  <img src="assets/Screenshot-3.png" alt="Compatibility Data section: the save warning text, the Clear rows, the usage bar, and the items list" width="32%">
</p>

## Install

1. Install [Decky Loader](https://decky.xyz/) on your Steam Deck, if you do not have it yet.
2. If the original **Storage Cleaner** is installed, uninstall it: in the Decky settings (gear icon), open **Plugins**, find Storage Cleaner, and select **Uninstall**.
3. On the Steam Deck, open the [latest release](https://github.com/beallio/decky-storage-cleaner-rust/releases/latest) and download `decky-storage-cleaner-rust.zip`.
4. Press the Quick Access button (`…`), open the Decky tab (plug icon), and select the gear icon.
5. In **General**, turn on **Developer mode**. Then open **Developer** and select **Install Plugin from ZIP File**. Choose the file that you downloaded.

## Use

1. Press the Steam button, open **Settings**, and select **Storage Cleaner** in the list on the left (below **Developer**, near the bottom). The plugin is not in the Quick Access menu.
2. Each section looks like Steam's **Storage** page.
   - At the top are three **Clear** rows: **All games**, **Not installed**, and **Selected**. Each row shows the number of games and how much space their data uses.
   - Below them, you see the folder, the number of listed games, and their total size. A coloured bar shows the five games that use the most space. **Other** groups the remaining games. The legend below the bar shows the names and sizes.
   - **Items** shows the number of games in the list. Use the menu to sort by **Size on Disk** (largest first), **Name**, or **Install status**. The button next to the menu reverses the order.
   - Each game shows its name, size, and picture if available. A small line below the name can show **Not installed**, **Non-Steam**, or a save warning.
3. Press **A** on a game to select it. Press **X** on any game in that section to clear the selected games' data. Or use the **Clear** button in one of the three rows. The plugin shows how much space you will free and asks you to confirm before it deletes anything.

Only games that Steam knows by name are listed, so only those are cleared. Compatibility data of a game that is not installed can still hold your saves. Check the save warnings before you clear it.

## Troubleshooting

- **A game is not in the list:** Steam does not know a name for that folder (for example, an uninstalled non-Steam shortcut). The plugin does not touch these folders.
- **"Could not clear" message:** the message shows the reason for each game, for example a folder that was not a normal folder or a file that the plugin had no permission to delete.
- **The list stays empty or keeps loading:** restart Steam, or reinstall the plugin.
- **No Storage Cleaner page in Settings:** restart Steam. If the page is still missing, a Steam update may have changed the Settings menu; report it as an issue.
- **A Storage Cleaner entry in the Decky Quick Access menu:** the original plugin is still installed. Uninstall it, because this plugin has no Quick Access entry.

## Credits

Original plugin by [Matt Carlucci](https://github.com/mcarlucci/decky-storage-cleaner). Rust rewrite and hard fork by [beallio](https://github.com/beallio). Developer notes are in [DEVELOPMENT.md](DEVELOPMENT.md).
