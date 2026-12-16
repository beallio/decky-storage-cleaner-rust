import { callable, definePlugin, toaster } from "@decky/api";
import {
  ConfirmModal,
  DialogBody,
  DialogButton,
  DialogControlsSection,
  Dropdown,
  ErrorBoundary,
  Field,
  Focusable,
  type IAppOverview,
  showModal
} from "@decky/ui";
import { FC, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FaBoxOpen, FaCheckSquare, FaRegSquare, FaSortAmountDown, FaSortAmountUp } from "react-icons/fa";
import { type Game, type Group, type SortKey, formatBytes, gamesLabel, nameList, segments, sortGames, summary } from "./cacheModel";
import { installNativeSettings } from "./nativeSettings";
import { getAppDetails } from "./utils";

const SETTINGS_ROUTE = "/settings/storage-cleaner";

type Kind = "shadercache" | "compatdata";
type ClearAction = "all" | "uninstalled" | "selected";

interface Entry {
  appid: string;
  bytes: number;
}

interface DeleteResult {
  deleted: string[];
  failed: { appid: string; error: string }[];
}

const scan = callable<[kind: Kind], { entries: Entry[] }>("scan");
const deleteEntries = callable<[kind: Kind, appids: string[]], DeleteResult>("delete");

const SECTIONS: Record<Kind, { title: string; description: string }> = {
  shadercache: {
    title: "Shader Cache",
    description: "Steam rebuilds it the next time you play."
  },
  compatdata: {
    title: "Compatibility Data",
    description: "Steam rebuilds it, but games without confirmed Steam Cloud sync may keep saves here."
  }
};

const palette = ["#1a9fff", "#ad66bb", "#ffc82c", "#59bf40", "#ef806c", "#67707b"];
const choices: { data: SortKey; label: string }[] = [
  { data: "size", label: "Size on Disk" },
  { data: "name", label: "Name" },
  { data: "status", label: "Install status" }
];
const css = `
.sc-look-heading { display:flex; align-items:center; font-size:16px; font-weight:500; line-height:20px; color:white; padding:8px 8px 0; margin-top:8px; }
.sc-look-controls { display:flex; align-items:center; gap:13px; }
.DialogBody .sc-look-controls button.DialogButton:enabled { display:flex; align-items:center; justify-content:center; border-radius:0; background:transparent; color:white; min-width:0; width:auto; margin:1px 0 0; padding:4px 0; font-size:16px; line-height:20px; font-weight:400; height:28px; }
.sc-look-controls [role=combobox] > div { flex-direction:row-reverse; }
.DialogBody .sc-look-controls button.DialogButton:enabled:hover { background:#3d4450; }
.DialogBody .sc-look-controls button.DialogButton:enabled:focus { background:white; color:black; padding-inline:8px; }
.DialogBody .DialogControlsSection .sc-look-row[role=checkbox] { margin:0; scroll-margin-top:0; border-radius:0; background:transparent; animation:none; transform:none; }
.sc-look-row > div { max-width:100%; }
.DialogBody .DialogControlsSection .sc-look-row[role=checkbox]:hover { background:rgba(255,255,255,.05); }
.DialogBody .DialogControlsSection .sc-look-row[role=checkbox]:focus { background:#3d4450; }
`;
const micro = { fontSize: 12, lineHeight: "22px", fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.5 } as const;
const ellipsis = { overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" } as const;

// A user can leave the Settings page and come back while a delete still runs. The new page waits
// for that delete before it scans, or it would list deleted folders.
const pendingDelete: Partial<Record<Kind, Promise<unknown>>> = {};

// The save-loss warning comes first, so a long list cannot push it off the screen.
// A plain function, not a component: showModal gives closeModal to the root element, which must be ConfirmModal.
export function clearDialog(title: string, list: Game[], isCompat: boolean, onOK: () => void) {
  const bytes = list.reduce((sum, game) => sum + game.bytes, 0);
  const unsafe = isCompat ? list.filter(game => game.is_not_steam_cloud_supported) : [];
  return (
    <ConfirmModal
      bDestructiveWarning
      strTitle={`Clear ${title.toLowerCase()} for ${gamesLabel(list.length)}?`}
      strOKButtonText="Clear"
      onOK={onOK}
    >
      {unsafe.length > 0 && (
        <div style={{ color: "var(--gpColor-Red, #ec5d5e)", marginBottom: "8px" }}>
          ⚠ Clearing can delete saves of {gamesLabel(unsafe.length)} without confirmed Steam Cloud sync: {nameList(unsafe)}.
        </div>
      )}
      <div>Frees {formatBytes(bytes)}: {nameList(list)}.</div>
    </ConfirmModal>
  );
}

function artwork(overview: IAppOverview): string[] {
  if (overview.BIsShortcut()) return window.appStore.GetCustomLandcapeImageURLs?.(overview) ?? [];
  const store = window.appDetailsStore;
  return store?.GetHeaderImages?.(overview) ?? [];
}

function Capsule({ urls }: { urls: string[] }) {
  const [index, setIndex] = useState(0);
  return (
    <div style={{ flex: "0 0 98px", height: 46, background: "#292e35", margin: "0 16px 0 10px" }}>
      {urls[index] && (
        <img
          src={urls[index]}
          alt=""
          loading="lazy"
          style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
          onError={() => setIndex(i => i + 1)}
        />
      )}
    </div>
  );
}

// Only entries that Steam can name are shown, so only those can be cleared.
async function loadGames(kind: Kind): Promise<Game[]> {
  await pendingDelete[kind]?.catch(() => undefined);
  const { entries } = await scan(kind);
  // Steam never answers a details request for some IDs, such as 0, and each waits for the timeout.
  // Every app that Steam names in the library has an overview, so ask only for those.
  const known = entries.flatMap(entry => {
    const overview = entry.bytes ? window.appStore.GetAppOverviewByAppID(parseInt(entry.appid)) : null;
    // Steam returns a live IAppOverview with BIsShortcut(), but Decky types the lookup as its base type.
    return overview ? [{ entry, overview: overview as IAppOverview }] : [];
  });
  const details = await Promise.all(known.map(({ entry }) => getAppDetails(parseInt(entry.appid))));
  return sortGames(known.flatMap(({ entry, overview }, i) => {
    const info = details[i];
    if (!info?.strDisplayName) return [];
    // iInstallFolder is -1 both for shortcuts and for Steam games that are not installed.
    const group: Group = overview.BIsShortcut()
      ? "shortcut"
      : info.iInstallFolder === -1 ? "uninstalled" : "installed";
    return [{
      ...entry,
      name: info.strDisplayName,
      art: artwork(overview),
      group,
      is_not_steam_cloud_supported: info.eCloudStatus === 1
    }];
  }));
}

const Usage: FC<{ kind: Kind; games: Game[] | null; error: string | null }> = ({ kind, games, error }) => {
  const parts = useMemo(() => games ? segments(games) : [], [games]);
  const total = parts.reduce((sum, part) => sum + part.bytes, 0);
  return (
    <div style={{ padding: "16px 8px 0" }}>
      <div style={{ ...micro, color: "#67707b", marginBottom: 4 }}>
        ~/.steam/steam/steamapps/{kind} · {error !== null ? "Unknown" : games === null ? "Scanning…" : `${gamesLabel(games.length)} · ${formatBytes(total)}`}
      </div>
      {games && total > 0 && (
        <>
          <div style={{ display: "flex", height: 8, borderRadius: 10, overflow: "hidden" }}>
            {parts.map((part, i) => (
              <div key={i} style={{ width: `${part.bytes / total * 100}%`, background: palette[i] }} />
            ))}
          </div>
          <div style={{ ...micro, display: "flex", flexWrap: "wrap", marginTop: 4, fontSize: 10, lineHeight: "20px", color: "white" }}>
            {parts.map((part, i) => (
              <div key={i} style={{ display: "flex", alignItems: "center", whiteSpace: "nowrap", marginInlineEnd: 10, gap: 4 }}>
                <span style={{ width: 8, height: 8, borderRadius: "50%", background: palette[i] }} />
                <span style={{ ...ellipsis, maxWidth: 128 }}>
                  {part.other ? `Other (${games.filter(game => game.bytes > 0).length - i})` : part.name}
                </span>
                <span style={{ color: "#b8bcbf" }}>{formatBytes(part.bytes)}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
};

const CacheSection: FC<{ kind: Kind }> = ({ kind }) => {
  const { title, description } = SECTIONS[kind];
  const isCompat = kind === "compatdata";
  const [games, setGames] = useState<Game[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState<ClearAction | null>(null);
  const [sort, setSort] = useState<SortKey>("size");
  const [reverse, setReverse] = useState(false);
  const ordered = useMemo(() => games ? sortGames(games, sort, reverse) : [], [games, sort, reverse]);
  const Direction = reverse ? FaSortAmountUp : FaSortAmountDown;
  const mounted = useRef(true);
  const section = useRef<HTMLDivElement>(null);
  const focusIndex = useRef<number | null>(null);

  function rememberFocus() {
    const root = section.current;
    const active = root?.ownerDocument.activeElement;
    if (root && active && root.contains(active)) {
      focusIndex.current = Array.from(root.querySelectorAll('[role="checkbox"]')).indexOf(active);
    }
  }

  useLayoutEffect(() => {
    // Keep the index until the scan replaces the rows.
    if (games === null && error === null) return;
    const root = section.current;
    const index = focusIndex.current;
    focusIndex.current = null;
    if (index === null || !root || root.ownerDocument.activeElement !== root.ownerDocument.body) return;
    const rows = root.querySelectorAll<HTMLElement>('[role="checkbox"]');
    const next = rows[Math.min(index, rows.length - 1)] ?? root.querySelector<HTMLElement>('button, [tabindex="0"]');
    next?.focus();
  }, [games, error]);

  async function refresh() {
    rememberFocus();
    setGames(null);
    setError(null);
    try {
      const list = await loadGames(kind);
      if (!mounted.current) return;
      // A Clear button focused during the scan disappears when the result is empty.
      rememberFocus();
      setGames(list);
    } catch (e) {
      console.error(e);
      if (!mounted.current) return;
      rememberFocus();
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  useEffect(() => {
    mounted.current = true;
    void refresh();
    return () => {
      mounted.current = false;
    };
  }, []);

  function toggle(appid: string) {
    if (busy) return;
    setSelected(ids => ids.includes(appid) ? ids.filter(id => id !== appid) : [...ids, appid]);
  }

  async function clear(appids: string[], which: ClearAction) {
    setBusy(which);
    try {
      const job = deleteEntries(kind, appids);
      pendingDelete[kind] = job;
      const { deleted, failed } = await job;
      if (failed.length === 0) {
        if (!mounted.current) return;
        // The other folders do not change size. Do not scan them again.
        const removed = new Set(deleted);
        rememberFocus();
        setGames(list => list && list.filter(({ appid }) => !removed.has(appid)));
        setSelected(ids => ids.filter(id => !removed.has(id)));
        return;
      }
      toaster.toast({
        title: `Could not clear ${failed.length} item(s)`,
        body: failed.map(({ appid, error }) => `${appid}: ${error}`).join("\n")
      });
    } catch (e) {
      toaster.toast({ title: "Storage Cleaner", body: String(e) });
    } finally {
      if (mounted.current) setBusy(null);
    }
    // A failed delete can leave part of a folder. Measure the folders again.
    if (!mounted.current) return;
    setSelected([]);
    await refresh();
  }

  function confirm(list: Game[], which: ClearAction) {
    if (busy || !list.length) return;
    showModal(clearDialog(title, list, isCompat, () => clear(list.map(game => game.appid), which)));
  }

  function clearRow(which: ClearAction, label: string, list: Game[]) {
    let detail = games === null
      ? "Scanning…"
      : summary(list, which === "selected" ? "None selected" : "None");
    if (which === "all" && isCompat) {
      const count = list.reduce((n, game) => game.is_not_steam_cloud_supported ? n + 1 : n, 0);
      if (count) detail += ` · ⚠ ${count} without confirmed Steam Cloud sync`;
    }
    return (
      <Field label={label} description={detail}>
        <DialogButton disabled={!!busy || !list.length} onClick={() => confirm(list, which)}>
          {busy === which ? "Clearing…" : "Clear"}
        </DialogButton>
      </Field>
    );
  }

  const selectedIds = new Set(selected);
  const chosen = games?.filter(game => selectedIds.has(game.appid)) ?? [];
  const clearSelected = chosen.length && !busy ? () => confirm(chosen, "selected") : undefined;
  const secondaryAction = clearSelected ? `Clear Selected (${chosen.length})` : undefined;

  function gameRow(game: Game) {
    const checked = selectedIds.has(game.appid);
    const Icon = checked ? FaCheckSquare : FaRegSquare;
    const aria = { role: "checkbox", "aria-checked": checked, "aria-label": game.name };
    const group = game.group === "uninstalled" ? "Not installed" : game.group === "shortcut" ? "Non-Steam" : null;
    const unsafe = isCompat && game.is_not_steam_cloud_supported;
    return (
      <Field
        key={game.appid}
        focusable
        highlightOnFocus
        {...aria}
        className="sc-look-row"
        padding="none"
        bottomSeparator="none"
        childrenContainerWidth="max"
        onClick={() => toggle(game.appid)}
        onSecondaryButton={clearSelected}
        onSecondaryActionDescription={secondaryAction}
      >
        <div style={{
          display: "flex", alignItems: "center", width: "100%", minHeight: 58, padding: "6px 8px",
          boxSizing: "border-box", color: "white", textAlign: "start"
        }}>
          <Icon size={16} style={{ flexShrink: 0, color: checked ? "#1a9fff" : "#b8bcbf" }} aria-hidden />
          <Capsule urls={game.art} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ ...ellipsis, fontSize: 16, fontWeight: 500, lineHeight: "20px" }}>{game.name}</div>
            {(group || unsafe) && (
              <div style={{ ...micro, color: "#8b929a", marginTop: 4 }}>
                {group}{unsafe && <span style={{ color: "#ffc53d" }}> ⚠ Steam Cloud sync unconfirmed</span>}
              </div>
            )}
          </div>
          <span style={{ ...micro, whiteSpace: "nowrap", marginInline: 8 }}>{formatBytes(game.bytes)}</span>
        </div>
      </Field>
    );
  }

  return (
    <DialogControlsSection ref={section}>
      <div className="SettingsDialogSubHeader">{title}</div>
      <div style={{ color: "#8b929a", fontSize: 14, lineHeight: "20px", marginBottom: 8 }}>{description}</div>
      {error !== null ? (
        <Field label="Could not scan" description={error}>
          <DialogButton onClick={refresh}>Try Again</DialogButton>
        </Field>
      ) : games?.length === 0 ? (
        <Field label="Nothing to clear" focusable />
      ) : (
        <>
          {clearRow("all", "All games", games ?? [])}
          {clearRow("uninstalled", "Not installed", games?.filter(game => game.group === "uninstalled") ?? [])}
          {clearRow("selected", "Selected", chosen)}
        </>
      )}
      {/* Like Steam's Storage page: the usage bar sits between the actions and the item list. */}
      <Usage kind={kind} games={games} error={error} />
      {error === null && games !== null && games.length > 0 && (
        <>
          <div className="sc-look-heading">
            Items <span style={{ marginInlineStart: 8, color: "#8b929a" }}>{games.length}</span>
            <div style={{ height: 2, flex: 1, marginInline: 10, background: "rgba(103,112,123,.3)" }} />
            <Focusable flow-children="row" className="sc-look-controls">
              <Dropdown
                rgOptions={choices}
                selectedOption={sort}
                menuLabel="Sort by"
                onChange={({ data }) => {
                  setSort(data);
                  setReverse(false);
                }}
              />
              <DialogButton aria-label="Reverse sort order" onClick={() => setReverse(value => !value)}>
                <Direction size={16} />
              </DialogButton>
            </Focusable>
          </div>
          {ordered.map(gameRow)}
        </>
      )}
    </DialogControlsSection>
  );
};

const SettingsPage: FC = () => (
  <>
    <style>{css}</style>
    <DialogBody>
      <CacheSection kind="shadercache" />
      <CacheSection kind="compatdata" />
      <DialogControlsSection>
        <div className="SettingsDialogSubHeader">About</div>
        {/* focusable: the controller scrolls by moving focus, so the last row must take focus. */}
        <Field label="Version" focusable>{__PLUGIN_VERSION__}</Field>
      </DialogControlsSection>
    </DialogBody>
  </>
);

export default definePlugin(() => {
  const dispose = installNativeSettings({
    title: "Storage Cleaner",
    route: SETTINGS_ROUTE,
    visible: true,
    icon: <FaBoxOpen />,
    content: (
      <ErrorBoundary>
        <SettingsPage />
      </ErrorBoundary>
    )
  });
  if (!dispose) {
    console.error("Storage Cleaner: this Steam or Decky Loader version cannot show the Settings page.");
  }
  // No content: Decky lists only plugins with content in the Quick Access menu; the Settings page is the only UI.
  return {
    name: "Storage Cleaner (Rust)",
    icon: <FaBoxOpen />,
    onDismount: dispose
  };
});
