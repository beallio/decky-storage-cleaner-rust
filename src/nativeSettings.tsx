import { routerHook } from "@decky/api";
import {
    Navigation,
    SidebarNavigation,
    afterPatch,
    type SidebarNavigationPage,
} from "@decky/ui";
import {
    cloneElement,
    isValidElement,
    type ReactElement,
    type ReactNode,
} from "react";

const SETTINGS_ROUTE = "/settings";
const ROUTES_PREFIX = "/routes";
const DEVELOPER_ROUTE = "/settings/developer";
const FALLBACK_ROUTE = "/settings/system";
const MAX_WRAPPER_DEPTH = 4;

type NativePage = SidebarNavigationPage & { route: string };
type NativeRoutePage = { route: string; visible?: unknown };
type ElementProps = { children?: ReactNode; pages?: unknown };
type NativeElement = ReactElement<ElementProps>;
type NativeComponent = Exclude<NativeElement["type"], string>;

function isWithinOwnedRoute(pathname: string, base: string): boolean {
    return pathname === base || pathname.startsWith(`${base}/`);
}

function isOnOwnedRoute(pathname: string, route: string): boolean {
    return isWithinOwnedRoute(pathname, route) || isWithinOwnedRoute(pathname, `${ROUTES_PREFIX}${route}`);
}

/**
 * Adds a page to Steam's native Settings sidebar.
 *
 * Returns a disposer, or undefined when the running Decky/Steam build does not expose the APIs this needs.
 * Only the route patch installed here is modified; the native pages, their array, and unrelated plugins' elements
 * are left untouched.
 */
export function installNativeSettings(page: NativePage): (() => void) | undefined {
    const hook = routerHook;
    const navigate = Navigation;
    const patchAfter = afterPatch;

    if (
        !hook ||
        typeof hook.addPatch !== "function" ||
        typeof hook.removePatch !== "function" ||
        !navigate ||
        typeof navigate.Navigate !== "function" ||
        typeof patchAfter !== "function" ||
        typeof SidebarNavigation !== "function" ||
        typeof cloneElement !== "function" ||
        typeof isValidElement !== "function"
    ) {
        return undefined;
    }

    const { route } = page;
    const ownedPatches: { unpatch: () => void }[] = [];
    const wrappers = new WeakMap<Function, Map<number, NativeComponent>>();
    const ownedTypes = new WeakSet<Function>();
    let active = true;
    let disposed = false;

    function isElement(node: ReactNode): node is NativeElement {
        return node !== null && typeof node === "object" && isValidElement(node);
    }

    function isRoutePage(value: unknown): value is NativeRoutePage {
        return (
            value !== null &&
            typeof value === "object" &&
            "route" in value &&
            typeof value.route === "string"
        );
    }

    function isNativePage(value: unknown): value is NativeRoutePage | "separator" {
        return value === "separator" || isRoutePage(value);
    }

    // A real native list has route-bearing pages and may contain group separators.
    function isNativePageList(value: unknown): value is (NativeRoutePage | "separator")[] {
        return (
            Array.isArray(value) &&
            value.length > 0 &&
            value.some(item => isRoutePage(item) && item.route === FALLBACK_ROUTE) &&
            value.every(isNativePage)
        );
    }

    function insertNavigation(tree: ReactNode): { node: ReactNode; found: boolean } {
        if (Array.isArray(tree)) {
            for (let i = 0; i < tree.length; i++) {
                const result = insertNavigation(tree[i]);
                if (!result.found) continue;
                if (result.node === tree[i]) return { node: tree, found: true };
                const next = tree.slice();
                next[i] = result.node;
                return { node: next, found: true };
            }
            return { node: tree, found: false };
        }
        if (!isElement(tree)) return { node: tree, found: false };

        if (tree.type === SidebarNavigation) {
            const pages = tree.props.pages;
            if (!isNativePageList(pages)) return { node: tree, found: false };
            if (pages.some(item => isRoutePage(item) && item.route === route)) {
                return { node: tree, found: true };
            }

            const developer = pages.findIndex(
                item => isRoutePage(item) && item.route === DEVELOPER_ROUTE && item.visible !== false,
            );
            const at = developer < 0 ? pages.length : developer + 1;
            const nextPages = [...pages.slice(0, at), page, ...pages.slice(at)];
            return { node: cloneElement(tree, { pages: nextPages }), found: true };
        }

        const children = tree.props.children;
        if (children == null) return { node: tree, found: false };
        const result = insertNavigation(children);
        if (!result.found) return { node: tree, found: false };
        if (result.node === children) return { node: tree, found: true };
        return { node: cloneElement(tree, { children: result.node }), found: true };
    }

    function wrap(original: NativeComponent, depth: number): NativeComponent {
        let byDepth = wrappers.get(original);
        if (!byDepth) {
            byDepth = new Map();
            wrappers.set(original, byDepth);
        }
        const cached = byDepth.get(depth);
        if (cached) return cached;

        const holder = { type: original };
        const patch = patchAfter(holder, "type", (_args, result) =>
            active ? discover(result, depth + 1) : result,
        );
        ownedPatches.push(patch);
        const wrapped = holder.type;
        ownedTypes.add(wrapped);
        byDepth.set(depth, wrapped);
        return wrapped;
    }

    function wrapComponents(tree: ReactNode, depth: number): ReactNode {
        if (depth >= MAX_WRAPPER_DEPTH) return tree;

        if (Array.isArray(tree)) {
            let next = tree;
            for (let i = 0; i < tree.length; i++) {
                const child = wrapComponents(tree[i], depth);
                if (child === tree[i]) continue;
                if (next === tree) next = tree.slice();
                next[i] = child;
            }
            return next;
        }
        if (!isElement(tree)) return tree;

        if (typeof tree.type === "function") {
            const type = tree.type;
            const callable: Function = type;
            if (type === SidebarNavigation || ownedTypes.has(type)) return tree;
            // A class cannot be called as a function without `new`; leave it to React.
            if (callable.prototype?.isReactComponent) return tree;

            const wrapped = wrap(type, depth);
            if (wrapped === type) return tree;
            return { ...tree, type: wrapped };
        }

        const children = tree.props.children;
        if (children == null) return tree;
        const next = wrapComponents(children, depth);
        return next === children ? tree : cloneElement(tree, { children: next });
    }

    function discover(tree: ReactNode, depth: number): ReactNode {
        const injected = insertNavigation(tree);
        return injected.found ? injected.node : wrapComponents(tree, depth);
    }

    const token = hook.addPatch(SETTINGS_ROUTE, props => {
        if (!active) return props;
        const child = props?.children;
        if (child == null) return props;
        const next = discover(child, 0);
        return next === child ? props : { ...props, children: next };
    });

    const dispose = () => {
        if (disposed) return;
        disposed = true;

        try {
            const pathname = globalThis.location?.pathname ?? "";
            if (isOnOwnedRoute(pathname, route)) {
                navigate.Navigate(FALLBACK_ROUTE);
            }
        } finally {
            active = false;
            try {
                hook.removePatch(SETTINGS_ROUTE, token);
            } finally {
                for (let i = ownedPatches.length - 1; i >= 0; i--) ownedPatches[i].unpatch();
            }
        }
    };

    return dispose;
}
