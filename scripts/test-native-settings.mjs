import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const ELEMENT = Symbol.for("storage-cleaner.test.element");
const MEMO = Symbol.for("storage-cleaner.test.memo");
const PATCHED = Symbol("loader-patched");

function h(type, config, ...children) {
    const props = { ...(config ?? {}) };
    if (children.length) props.children = children.length === 1 ? children[0] : children;
    return { $$typeof: ELEMENT, type, key: null, ref: null, props };
}
function clone(element, config) {
    return {
        $$typeof: element.$$typeof, type: element.type, key: element.key, ref: element.ref,
        props: { ...element.props, ...config },
    };
}
function isElement(node) {
    return !!node && typeof node === "object" && node.$$typeof === ELEMENT;
}

// Production imports remain live so each fixture can also exercise missing APIs.
const state = { routerHook: undefined, ui: {} };
globalThis.__nativeSettingsTest = state;
const stubs = {
    react: `
        const ELEMENT = Symbol.for("storage-cleaner.test.element");
        export const cloneElement = ${clone.toString()};
        export const isValidElement = ${isElement.toString()};
    `,
    "@decky/api": `
        export let routerHook;
        globalThis.__nativeSettingsSetRouter = next => { routerHook = next; };
    `,
    "@decky/ui": `
        export let Navigation, SidebarNavigation, afterPatch;
        globalThis.__nativeSettingsSetUi = next => {
            Navigation = next.Navigation;
            SidebarNavigation = next.SidebarNavigation;
            afterPatch = next.afterPatch;
        };
    `,
};
const bundle = await build({
    absWorkingDir: fileURLToPath(new URL("../", import.meta.url)),
    entryPoints: ["src/nativeSettings.tsx"],
    bundle: true, write: false, format: "esm", platform: "neutral", target: "es2020",
    plugins: [{
        name: "native-settings-stubs",
        setup(api) {
            api.onResolve({ filter: /^(react|@decky\/api|@decky\/ui)$/ }, args => ({
                path: args.path, namespace: "test-stub",
            }));
            api.onLoad({ filter: /.*/, namespace: "test-stub" }, args => ({
                contents: stubs[args.path], loader: "js",
            }));
        },
    }],
});
const { installNativeSettings } = await import(
    `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`
);

// Resolve only what these fixtures use; classes are deliberately never invoked.
function render(node) {
    if (Array.isArray(node)) return node.map(render);
    if (!isElement(node)) return node;
    const { type, props } = node;
    if (typeof type === "function") {
        if (type.prototype?.isReactComponent) return node;
        return render(type(props));
    }
    if (type?.$$typeof === MEMO) return render(type.type(props));
    return { ...node, props: { ...props, children: render(props.children) } };
}
function findAll(node, predicate, found = []) {
    if (Array.isArray(node)) {
        for (const child of node) findAll(child, predicate, found);
    } else if (isElement(node)) {
        if (predicate(node)) found.push(node);
        findAll(node.props.children, predicate, found);
    }
    return found;
}
function SidebarNavigation(props) {
    return h("native-sidebar", { pages: props.pages });
}
function pagesOf(rendered) {
    const sidebars = findAll(rendered, node => node.type === "native-sidebar");
    assert.equal(sidebars.length, 1, "native Settings still renders exactly once");
    return sidebars[0].props.pages;
}
const routesOf = pages => pages.filter(page => typeof page === "object").map(page => page.route);
const hasRoute = (tree, route = "/settings/storage-cleaner") => routesOf(pagesOf(tree)).includes(route);
const hasMarker = tree => findAll(tree, node => node.props["data-competitor"]).length === 1;

function setRouter(router) {
    state.routerHook = router;
    globalThis.__nativeSettingsSetRouter(router);
}
function setUi(ui) {
    state.ui = ui;
    globalThis.__nativeSettingsSetUi(ui);
}
function setPathname(pathname) {
    Object.defineProperty(globalThis, "location", {
        value: { pathname }, configurable: true, writable: true,
    });
}

function createRouter() {
    const callbacks = new Set();
    return {
        callbacks,
        addPatch(route, callback) {
            assert.equal(route, "/settings");
            callbacks.add(callback);
            return callback;
        },
        removePatch(route, callback) {
            assert.equal(route, "/settings");
            callbacks.delete(callback);
        },
        // Decky's callback Set is reapplied to the original child after additions/removals.
        // Its first patch receives a function shim; later patches retain the preceding type.
        apply(initialChild) {
            let child = initialChild;
            for (const callback of callbacks) {
                const originalType = child.type;
                const type = child[PATCHED] ? originalType : props => h(originalType, props);
                child = callback({ path: "/settings", children: { ...clone(child), type } }).children;
                child[PATCHED] = true;
            }
            return child;
        },
    };
}

// Same holder mutation, original-call-before-handler, and reverse-chain unpatch semantics as @decky/ui.
function afterPatch(object, property, handler) {
    let patch;
    const original = object[property];
    const patched = function (...args) {
        return handler.call(this, args, patch.original.apply(this, args));
    };
    Object.assign(patched, original);
    object[property] = patched;
    patch = {
        original, patchedFunction: patched, hasUnpatched: false,
        unpatch() {
            assert.equal(patch.hasUnpatched, false, "owned holder is only unpatched once");
            let target = object;
            let key = property;
            while (target[key] && target[key] !== patched) {
                target = target[key].__deckyPatch;
                key = "original";
            }
            target[key] = patch.original;
            patch.hasUnpatched = true;
        },
    };
    patched.__deckyPatch = patch;
    return patch;
}
function setup(pathname = "/library/home") {
    const patches = [];
    const router = createRouter();
    const navigation = {
        calls: [],
        Navigate(path) {
            this.calls.push({ path, callbacks: router.callbacks.size });
            setPathname(path);
        },
    };
    setRouter(router);
    setUi({
        SidebarNavigation, Navigation: navigation,
        afterPatch(...args) {
            const patch = afterPatch(...args);
            patches.push(patch);
            return patch;
        },
    });
    setPathname(pathname);
    return { router, navigation, patches };
}
function nativePages() {
    return [
        { route: "/settings/general", title: "General", content: h("div") },
        "separator",
        { route: "/settings/developer", title: "Developer", content: h("div"), visible: true },
        { route: "/settings/system", title: "System", content: h("div") },
    ];
}
function pluginPage(route = "/settings/storage-cleaner") {
    return { route, title: "Storage Cleaner", visible: true, content: h("article"), icon: h("svg") };
}
function fixture(pages = nativePages()) {
    const nav = h(SidebarNavigation, { pages, title: "Settings", disableRouteReporting: true });
    const children = [h("header"), nav, "separator", h("footer")];
    const root = h("main", { id: "native" }, children);
    const NativeSettings = () => root;
    return { pages, nav, children, root, app: h(NativeSettings) };
}
const callbackOf = router => [...router.callbacks].at(-1);

// Structural insertion also covers props/array ownership, not just the rendered row.
test("inserts after visible Developer and immutably preserves pages, separators and siblings", () => {
    const { router } = setup();
    const native = fixture();
    const page = pluginPage();
    const dispose = installNativeSettings(page);
    const next = callbackOf(router)({ children: native.root }).children;
    assert.notEqual(next, native.root);
    assert.equal(next.props.id, "native");
    assert.notEqual(next.props.children, native.children);
    for (const index of [0, 2, 3]) assert.equal(next.props.children[index], native.children[index]);
    const nextNav = next.props.children[1];
    assert.equal(nextNav.props.title, "Settings");
    assert.equal(nextNav.props.disableRouteReporting, true);
    assert.deepEqual(nextNav.props.pages, [native.pages[0], "separator", native.pages[2], page, native.pages[3]]);
    assert.notEqual(nextNav.props.pages, native.pages);
    assert.equal(nextNav.props.pages[3], page);
    assert.equal(nextNav.props.pages[2], native.pages[2]);
    assert.equal(native.nav.props.pages, native.pages);
    assert.equal(native.children[1], native.nav);
    assert.equal(native.pages.length, 4);
    dispose();
});

test("appends when Developer is absent or explicitly invisible", () => {
    for (const hidden of ["absent", "invisible"]) {
        const { router } = setup();
        let pages = nativePages();
        if (hidden === "absent") pages = pages.filter(page => page.route !== "/settings/developer");
        else pages[2] = { ...pages[2], visible: false };
        const dispose = installNativeSettings(pluginPage());
        const next = callbackOf(router)({ children: fixture(pages).nav }).children;
        assert.equal(next.props.pages.at(-1).route, "/settings/storage-cleaner", hidden);
        assert.deepEqual(next.props.pages.slice(0, -1), pages);
        dispose();
    }
});

test("dedupes by route and rejects broken or non-native page lists", () => {
    const { router } = setup();
    const page = pluginPage();
    const dispose = installNativeSettings(page);
    const callback = callbackOf(router);
    const existing = fixture([...nativePages(), page]).nav;
    assert.equal(callback({ children: existing }).children, existing);
    for (const pages of [[], ["separator"], [null], [{ route: "/other" }], [...nativePages(), {}]]) {
        const nav = h(SidebarNavigation, { pages });
        assert.equal(callback({ children: nav }).children, nav);
    }
    const disposeDuplicate = installNativeSettings(pluginPage());
    assert.equal(routesOf(pagesOf(render(router.apply(fixture().app)))).filter(route => route === page.route).length, 1);
    disposeDuplicate();
    dispose();
});

test("caches wrapper identity across rerenders and preserves original render exceptions", () => {
    const { router, patches } = setup();
    const Native = () => fixture().root;
    const child = h(Native);
    const dispose = installNativeSettings(pluginPage());
    const callback = callbackOf(router);
    const first = callback({ children: child }).children;
    const second = callback({ children: child }).children;
    assert.equal(first.type, second.type);
    assert.equal(patches.filter(patch => patch.original === Native).length, 1);
    assert.equal(hasRoute(render(first)), true);
    const failure = new Error("native render failure");
    const Broken = () => { throw failure; };
    assert.throws(() => render(callback({ children: h(Broken) }).children), error => error === failure);
    dispose();
});

for (const removeFirst of [0, 1]) {
    test(`two adapters survive removal of adapter ${removeFirst + 1} first`, () => {
        const { router, patches } = setup();
        const native = fixture();
        const pages = [pluginPage(), pluginPage("/settings/other-plugin")];
        const disposers = pages.map(installNativeSettings);
        let rendered = render(router.apply(native.app));
        for (const page of pages) assert.equal(hasRoute(rendered, page.route), true);
        disposers[removeFirst]();
        rendered = render(router.apply(native.app));
        assert.equal(hasRoute(rendered, pages[removeFirst].route), false);
        assert.equal(hasRoute(rendered, pages[1 - removeFirst].route), true);
        disposers[1 - removeFirst]();
        assert.deepEqual(routesOf(pagesOf(render(router.apply(native.app)))), routesOf(native.pages));
        assert.equal(router.callbacks.size, 0);
        assert.equal(patches.every(patch => patch.hasUnpatched), true);
    });
}

function FunctionWrapper(props) {
    return h("div", { "data-competitor": "function" }, props.children);
}
for (const kind of ["function", "host"]) {
    for (const competitorFirst of [false, true]) {
        for (const removeCompetitorFirst of [false, true]) {
            test(`${kind} competitor: ${competitorFirst ? "competitor" : "adapter"} added first; ${removeCompetitorFirst ? "competitor" : "adapter"} removed first`, () => {
                const { router, patches } = setup();
                const native = fixture();
                const competitor = props => ({
                    ...props,
                    children: h(kind === "function" ? FunctionWrapper : "div", { "data-competitor": kind }, props.children),
                });
                if (competitorFirst) router.addPatch("/settings", competitor);
                const dispose = installNativeSettings(pluginPage());
                if (!competitorFirst) router.addPatch("/settings", competitor);
                let rendered = render(router.apply(native.app));
                assert.equal(hasRoute(rendered), true);
                assert.equal(hasMarker(rendered), true);
                if (removeCompetitorFirst) router.removePatch("/settings", competitor);
                else dispose();
                rendered = render(router.apply(native.app));
                assert.equal(hasRoute(rendered), removeCompetitorFirst);
                assert.equal(hasMarker(rendered), !removeCompetitorFirst);
                dispose();
                router.removePatch("/settings", competitor);
                assert.equal(router.callbacks.size, 0);
                assert.equal(patches.every(patch => patch.hasUnpatched), true);
            });
        }
    }
}

test("a class boundary installed before the adapter stays native without construction", () => {
    const { router, patches } = setup();
    const native = fixture();
    let constructions = 0;
    class Boundary {
        constructor() { constructions++; }
        render() { return this.props.route; }
    }
    Boundary.prototype.isReactComponent = {};
    const competitor = props => ({ ...props, children: h(Boundary, { route: props.children }) });
    router.addPatch("/settings", competitor);
    const dispose = installNativeSettings(pluginPage());
    const child = router.apply(native.app);
    assert.equal(child.type, Boundary);
    assert.equal(constructions, 0);
    assert.equal(patches.length, 0);
    const nativeOutput = Boundary.prototype.render.call({ props: child.props });
    assert.deepEqual(routesOf(pagesOf(render(nativeOutput))), routesOf(native.pages));
    dispose();
    assert.equal(router.callbacks.size, 1);
    router.removePatch("/settings", competitor);
});

test("memo/object boundaries are unchanged and five function layers remain native", () => {
    const { router, patches } = setup();
    const native = fixture();
    const memo = h({ $$typeof: MEMO, type: native.app.type });
    const dispose = installNativeSettings(pluginPage());
    const callback = callbackOf(router);
    assert.equal(callback({ children: memo }).children, memo);
    assert.equal(hasRoute(render(memo)), false);
    assert.equal(patches.length, 0);
    let Inner = () => native.root;
    for (let i = 1; i < 5; i++) {
        const Child = Inner;
        Inner = () => h(Child);
    }
    const rendered = render(callback({ children: h(Inner) }).children);
    assert.equal(hasRoute(rendered), false);
    assert.equal(pagesOf(rendered), native.pages);
    assert.equal(patches.length, 4);
    dispose();
});

test("missing APIs omit integration without adding a callback", () => {
    const mutations = [
        () => setRouter(undefined),
        () => setRouter({ removePatch() {} }),
        () => setRouter({ addPatch() {} }),
        ...["Navigation", "SidebarNavigation", "afterPatch"].map(name => () => setUi({ ...state.ui, [name]: undefined })),
        () => setUi({ ...state.ui, Navigation: {} }),
    ];
    for (const mutate of mutations) {
        const { router, patches } = setup();
        mutate();
        assert.equal(installNativeSettings(pluginPage()), undefined);
        assert.equal(router.callbacks.size, 0);
        assert.equal(patches.length, 0);
    }
});

test("disposal navigates before callback removal only on the owned path or true descendants; duplicate dispose is safe", () => {
    for (const [pathname, selected] of [
        ["/settings/storage-cleaner", true], ["/routes/settings/storage-cleaner", true],
        ["/settings/storage-cleaner/advanced", true], ["/routes/settings/storage-cleaner/advanced/deep", true],
        ["/library/home", false], ["/settings/storage-cleaner-extra", false],
        ["/routes/settings/storage-cleanerbackup", false], ["/routes/settings/other/storage-cleaner", false],
    ]) {
        const { router, navigation, patches } = setup(pathname);
        const dispose = installNativeSettings(pluginPage());
        render(router.apply(fixture().app));
        dispose();
        dispose();
        assert.deepEqual(navigation.calls, selected ? [{ path: "/settings/system", callbacks: 1 }] : [], pathname);
        assert.equal(router.callbacks.size, 0, pathname);
        assert.equal(patches.every(patch => patch.hasUnpatched), true, pathname);
    }
});

test("a captured wrapper and callback cannot reinsert after disposal", () => {
    const { router, patches } = setup();
    const native = fixture();
    const competitor = props => ({ ...props, children: h(FunctionWrapper, null, props.children) });
    router.addPatch("/settings", competitor);
    const dispose = installNativeSettings(pluginPage());
    const callback = callbackOf(router);
    assert.equal(hasRoute(render(router.apply(native.app))), true);
    const oldWrapper = patches.find(patch => patch.original === FunctionWrapper).patchedFunction;
    dispose();
    const count = patches.length;
    assert.equal(hasRoute(render(oldWrapper({ children: native.root }))), false);
    assert.equal(callback({ children: native.root }).children, native.root);
    assert.equal(patches.length, count);
    assert.equal(router.callbacks.size, 1, "unrelated callback stays installed");
    router.removePatch("/settings", competitor);
});
