import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const source = readFileSync(path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), "Runtime/Plugins/WebGL/elorasdk.xsolla.jspre"), "utf8");

function setup({ token = "jwt", signedIn = true, orderStatuses = ["done"], inventory = [], mobile = false } = {}) {
  const calls = [];
  const statuses = orderStatuses.slice();
  const widget = { handlers: {}, options: null, eventTypes: { CLOSE: "close" } };
  widget.init = (options) => { widget.options = options; };
  widget.on = (name, handler) => { widget.handlers[name] = handler; };
  widget.off = (name) => { delete widget.handlers[name]; };
  widget.open = () => queueMicrotask(() => widget.handlers.close?.());

  const Module = {};
  const state = { signedIn, prompted: 0, tracked: [], opened: [], overlay: null };
  const element = () => ({ style: {}, children: [], appendChild(child) { this.children.push(child); }, remove() { state.overlay = null; } });
  const document = { createElement: element, body: { appendChild: (child) => { state.overlay = child; } } };
  const window = {
    open: (url, target) => state.opened.push([url, target]),
    XPayStationWidget: widget,
    CrazyGames: {
      SDK: {
        user: {
          systemInfo: { device: { type: mobile ? "mobile" : "desktop" } },
          getXsollaUserToken: async () => { if (state.signedIn === false) throw new Error("guest"); return token; },
          showAuthPrompt: async () => { state.prompted++; state.signedIn = true; },
        },
        analytics: { trackOrder: (provider, order) => state.tracked.push([provider, order.status]) },
      },
    },
  };
  const fetch = async (url, options) => {
    const route = url.replace("https://store.xsolla.com/api/v2/project/777", "");
    calls.push([options.method, route, options.headers.Authorization ?? "", options.body ?? ""]);
    let body = {};

    if (route.startsWith("/items/virtual_items")) {
      body = route.includes("offset=0")
        ? { has_more: true, items: [{ sku: "sword", price: { amount: "2.99", currency: "USD" } }] }
        : { has_more: false, items: [{ sku: "shield", price: null }] };
    } else if (route.startsWith("/items/virtual_currency/package")) {
      body = { has_more: false, items: [{ sku: "coins", price: { amount: "0.99", currency: "EUR" } }] };
    } else if (route.startsWith("/user/inventory/items")) {
      body = { items: inventory };
    } else if (route.startsWith("/payment/item/")) {
      body = { order_id: 42, token: "pay-token" };
    } else if (route.startsWith("/order/")) {
      body = { status: statuses.length > 1 ? statuses.shift() : statuses[0] };
    }

    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  };

  new Function("Module", "window", "fetch", "navigator", "document", "setTimeout", source)(
    Module, window, fetch, { userAgent: "Mozilla/5.0 (Macintosh)", language: "en-US" }, document, (callback) => queueMicrotask(callback));

  return { actions: Module.EloraSDKExtensions.xsolla.actions, calls, widget, state };
}

test("catalog is paged and merged with currency packs, inventory becomes purchases", async () => {
  const { actions, calls } = setup({ inventory: [{ sku: "sword", quantity: 1 }, { sku: "gold", type: "virtual_currency", quantity: 5 }, { sku: "used", quantity: 0 }] });
  const result = await actions.initialize({ projectId: " 777 ", sandbox: true });

  assert.deepEqual(result.products, [
    { id: "sword", price: 2.99, currency: "USD", formatted: "2.99 USD" },
    { id: "shield", price: 0, currency: "", formatted: "" },
    { id: "coins", price: 0.99, currency: "EUR", formatted: "0.99 EUR" },
  ]);
  assert.deepEqual(result.purchases, [{ productId: "sword", token: "sword" }]);
  assert.equal(result.supported, true);
  assert.ok(calls.every((call) => call[2] === "Bearer jwt"));
});

test("project id is required", async () => {
  const { actions } = setup();
  await assert.rejects(actions.initialize({ projectId: "" }), (error) => error.result === "invalidParameters");
});

test("guest still gets the catalog, purchase asks to sign in", async () => {
  const { actions, state, calls } = setup({ signedIn: false });
  const result = await actions.initialize({ projectId: "777", sandbox: false });

  assert.equal(result.products.length, 3);
  assert.deepEqual(result.purchases, []);
  assert.deepEqual(await actions.purchase({ id: "sword" }), { productId: "sword", token: "sword" });
  assert.equal(state.prompted, 1);
  assert.ok(calls.some((call) => call[0] === "POST" && call[1] === "/payment/item/sword" && call[3] === JSON.stringify({ sandbox: false, quantity: 1 })));
});

test("purchase opens the lightbox without click or key closing and waits for delivery", async () => {
  const { actions, widget, state } = setup({ orderStatuses: ["paid", "paid", "done"] });
  await actions.initialize({ projectId: "777", sandbox: true });

  assert.deepEqual(await actions.purchase({ id: "sword" }), { productId: "sword", token: "sword" });
  assert.deepEqual(widget.options, { access_token: "pay-token", sandbox: true, lightbox: { closeByClick: false, closeByKeyboard: false } });
  assert.deepEqual(state.tracked, [["xsolla", "done"]]);
});

test("closing the payment without paying is a cancel", async () => {
  const { actions } = setup({ orderStatuses: ["new"] });
  await actions.initialize({ projectId: "777", sandbox: true });

  await assert.rejects(actions.purchase({ id: "sword" }), (error) => error.result === "cancelled");
});

test("consume spends an inventory item and skips currency packs", async () => {
  const { actions, calls } = setup();
  await actions.initialize({ projectId: "777", sandbox: true });
  calls.length = 0;

  assert.deepEqual(await actions.consume({ token: "coins" }), { consumed: true });
  assert.equal(calls.length, 0);
  assert.deepEqual(await actions.consume({ token: "sword" }), { consumed: true });
  assert.deepEqual(calls[0], ["POST", "/user/inventory/item/consume", "Bearer jwt", JSON.stringify({ sku: "sword", quantity: 1 })]);
});

test("without the CrazyGames SDK the module reports unsupported", async () => {
  const { actions } = setup();
  const Module = {};
  new Function("Module", "window", "fetch", "navigator", "document", "setTimeout", source)(Module, {}, async () => { throw new Error("no network"); }, { userAgent: "", language: "en" }, {}, setTimeout);

  assert.deepEqual(await Module.EloraSDKExtensions.xsolla.actions.initialize({ projectId: "777" }), { products: [], purchases: [], supported: false });
  assert.ok(actions);
});

test("on a phone the payment opens in a new tab from the player's tap", async () => {
  const { actions, state, widget } = setup({ mobile: true, orderStatuses: ["new", "paid", "done"] });
  await actions.initialize({ projectId: "777", sandbox: true });
  const purchase = actions.purchase({ id: "sword" });
  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.ok(state.overlay);
  assert.deepEqual(state.opened, []);
  const [title, open] = state.overlay.children[0].children;
  assert.equal(title.textContent, "The payment opens in a new tab");
  open.onclick();

  assert.deepEqual(await purchase, { productId: "sword", token: "sword" });
  assert.deepEqual(state.opened, [["https://sandbox-secure.xsolla.com/paystation4/?token=pay-token", "_blank"]]);
  assert.equal(state.overlay, null);
  assert.equal(widget.options, null);
});
