(function () {
  var StoreUrl = "https://store.xsolla.com/api/v2/project/";
  var WidgetUrl = "https://cdn.xsolla.net/payments-bucket-prod/embed/1.5.0/widget.min.js";
  var PayStationUrl = "https://secure.xsolla.com/paystation4/?token=";
  var SandboxPayStationUrl = "https://sandbox-secure.xsolla.com/paystation4/?token=";
  var PageSize = 50;
  var PollMilliseconds = 3000;
  var DeliveryChecks = 10;
  var PaymentTimeoutMilliseconds = 600000;
  var OverlayId = "elorasdk-xsolla-overlay";

  var projectId = "";
  var sandbox = false;
  var packs = {};

  function fail(result, message) {
    var error = new Error(message);
    error.result = result;
    return error;
  }

  function wait(milliseconds) {
    return new Promise(function (resolve) { setTimeout(resolve, milliseconds); });
  }

  function crazyUser() {
    var sdk = window.CrazyGames && window.CrazyGames.SDK;
    return sdk && sdk.user ? sdk.user : null;
  }

  function userToken(prompt) {
    var user = crazyUser();

    if (user === null || typeof user.getXsollaUserToken !== "function") {
      return Promise.reject(fail("unavailable", "CrazyGames SDK does not provide an Xsolla user token here."));
    }

    return Promise.resolve().then(function () { return user.getXsollaUserToken(); }).catch(function (error) {
      if (prompt === false || typeof user.showAuthPrompt !== "function") {
        throw error;
      }

      return Promise.resolve(user.showAuthPrompt()).then(function () { return user.getXsollaUserToken(); });
    }).then(function (token) {
      if (typeof token !== "string" || token === "") {
        throw fail("unavailable", "CrazyGames returned an empty Xsolla user token.");
      }

      return token;
    });
  }

  function request(method, path, token, body) {
    var headers = { "Content-Type": "application/json" };

    if (token) {
      headers.Authorization = "Bearer " + token;
    }

    return fetch(StoreUrl + encodeURIComponent(projectId) + path, {
      method: method,
      headers: headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    }).then(function (response) {
      return response.text().then(function (text) {
        var data = {};

        try {
          data = text === "" ? {} : JSON.parse(text);
        } catch (error) {
          data = {};
        }

        if (response.ok === false) {
          throw new Error("Xsolla " + method + " " + path + " failed with " + response.status + (data.errorMessage ? ": " + data.errorMessage : ""));
        }

        return data;
      });
    });
  }

  function pages(path, token) {
    var items = [];

    function next(offset) {
      return request("GET", path + "?limit=" + PageSize + "&offset=" + offset, token).then(function (data) {
        var page = Array.isArray(data.items) ? data.items : [];
        items = items.concat(page);
        return data.has_more === true && page.length > 0 ? next(offset + page.length) : items;
      });
    }

    return next(0);
  }

  function product(item) {
    var price = item.price || {};
    var amount = Number(price.amount || 0);
    var currency = String(price.currency || "");
    return { id: String(item.sku), price: amount, currency: currency, formatted: currency === "" ? "" : amount + " " + currency };
  }

  function catalog(token) {
    return pages("/items/virtual_items", token).then(function (items) {
      return pages("/items/virtual_currency/package", token).then(function (found) {
        packs = {};
        found.forEach(function (item) { packs[String(item.sku)] = true; });
        return items.concat(found);
      }, function () {
        return items;
      });
    }).then(function (items) {
      return items.filter(function (item) { return item && item.sku; }).map(product);
    });
  }

  function inventory(token) {
    return pages("/user/inventory/items", token).then(function (items) {
      return items.filter(function (item) {
        return item && item.sku && item.type !== "virtual_currency" && (item.quantity === undefined || item.quantity === null || Number(item.quantity) > 0);
      }).map(function (item) {
        return { productId: String(item.sku), token: String(item.sku) };
      });
    });
  }

  function owned() {
    return userToken(false).then(inventory, function () { return []; });
  }

  function orderStatus(orderId, token) {
    return request("GET", "/order/" + encodeURIComponent(orderId), token).then(function (data) { return String(data.status || ""); });
  }

  function delivered(orderId, token, checks) {
    return orderStatus(orderId, token).then(function (status) {
      if (status === "done") {
        return true;
      }

      if (status !== "paid" || checks <= 1) {
        return false;
      }

      return wait(PollMilliseconds).then(function () { return delivered(orderId, token, checks - 1); });
    }, function () {
      return false;
    });
  }

  function loadWidget() {
    if (window.XPayStationWidget) {
      return Promise.resolve(window.XPayStationWidget);
    }

    return new Promise(function (resolve, reject) {
      var script = document.createElement("script");
      script.src = WidgetUrl;
      script.async = true;
      script.onload = function () {
        if (window.XPayStationWidget) {
          resolve(window.XPayStationWidget);
        } else {
          reject(new Error("Xsolla Pay Station widget did not load."));
        }
      };
      script.onerror = function () { reject(new Error("Xsolla Pay Station widget did not load.")); };
      document.head.appendChild(script);
    });
  }

  function isMobile() {
    var user = crazyUser();
    var device = user && user.systemInfo && user.systemInfo.device ? user.systemInfo.device.type : "";
    return device === "mobile" || device === "tablet" || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "");
  }

  function payInLightbox(payToken) {
    return loadWidget().then(function (widget) {
      return new Promise(function (resolve) {
        var closeEvent = widget.eventTypes && widget.eventTypes.CLOSE ? widget.eventTypes.CLOSE : "close";

        function onClose() {
          widget.off(closeEvent, onClose);
          resolve();
        }

        widget.init({ access_token: payToken, sandbox: sandbox, lightbox: { closeByClick: false, closeByKeyboard: false } });
        widget.on(closeEvent, onClose);
        widget.open();
      });
    });
  }

  function texts() {
    var russian = /^ru/i.test(navigator.language || "");
    return russian
      ? { title: "Оплата откроется в новой вкладке", open: "Перейти к оплате", done: "Я оплатил", cancel: "Отмена" }
      : { title: "The payment opens in a new tab", open: "Continue to payment", done: "I have paid", cancel: "Cancel" };
  }

  function button(label, primary) {
    var element = document.createElement("button");
    element.type = "button";
    element.textContent = label;
    element.style.cssText = "font:600 16px/1 sans-serif;padding:14px 22px;border-radius:10px;border:0;cursor:pointer;margin:6px;" + (primary ? "background:#3286F6;color:#fff;" : "background:#2B3040;color:#fff;");
    return element;
  }

  function payInNewTab(payToken, orderId, token) {
    return new Promise(function (resolve) {
      var labels = texts();
      var overlay = document.createElement("div");
      var panel = document.createElement("div");
      var title = document.createElement("div");
      var open = button(labels.open, true);
      var cancel = button(labels.cancel, false);
      var finished = false;
      var started = Date.now();

      function finish() {
        if (finished) {
          return;
        }

        finished = true;
        overlay.remove();
        resolve();
      }

      function poll() {
        if (finished) {
          return;
        }

        if (Date.now() - started > PaymentTimeoutMilliseconds) {
          finish();
          return;
        }

        orderStatus(orderId, token).then(function (status) {
          if (status === "done" || status === "canceled" || status === "expired") {
            finish();
          } else {
            setTimeout(poll, PollMilliseconds);
          }
        }, function () {
          setTimeout(poll, PollMilliseconds);
        });
      }

      overlay.id = OverlayId;
      overlay.style.cssText = "position:fixed;inset:0;z-index:100000;background:rgba(3,4,9,0.82);display:flex;align-items:center;justify-content:center;";
      panel.style.cssText = "background:#141C3D;border-radius:16px;padding:24px;max-width:340px;text-align:center;";
      title.style.cssText = "font:600 17px/1.35 sans-serif;color:#fff;margin-bottom:16px;";
      title.textContent = labels.title;
      open.onclick = function () {
        window.open((sandbox ? SandboxPayStationUrl : PayStationUrl) + encodeURIComponent(payToken), "_blank");
        open.textContent = labels.done;
        open.onclick = finish;
        setTimeout(poll, PollMilliseconds);
      };
      cancel.onclick = finish;
      panel.appendChild(title);
      panel.appendChild(open);
      panel.appendChild(cancel);
      overlay.appendChild(panel);
      document.body.appendChild(overlay);
    });
  }

  function track(orderId, token) {
    var sdk = window.CrazyGames && window.CrazyGames.SDK;

    if (!sdk || !sdk.analytics || typeof sdk.analytics.trackOrder !== "function") {
      return Promise.resolve();
    }

    return request("GET", "/order/" + encodeURIComponent(orderId), token).then(function (order) {
      sdk.analytics.trackOrder("xsolla", order);
    }).catch(function () {});
  }

  function purchase(payload) {
    var sku = String(payload.id || "");

    if (sku === "") {
      return Promise.reject(fail("invalidParameters", "Product id is empty."));
    }

    return userToken(true).then(function (token) {
      return request("POST", "/payment/item/" + encodeURIComponent(sku), token, { sandbox: sandbox, quantity: 1 }).then(function (order) {
        var pay = isMobile() ? payInNewTab(order.token, order.order_id, token) : payInLightbox(order.token);

        return pay.then(function () {
          return delivered(order.order_id, token, DeliveryChecks);
        }).then(function (done) {
          if (done === false) {
            throw fail("cancelled", "The payment was not completed.");
          }

          return track(order.order_id, token);
        }).then(function () {
          return { productId: sku, token: sku };
        });
      });
    }, function (error) {
      throw error && error.result ? error : fail("cancelled", "The player is not signed in.");
    });
  }

  function consume(payload) {
    var sku = String(payload.token || "");

    if (packs[sku] === true) {
      return Promise.resolve({ consumed: true });
    }

    return userToken(false).then(function (token) {
      return request("POST", "/user/inventory/item/consume", token, { sku: sku, quantity: 1 });
    }).then(function () {
      return { consumed: true };
    });
  }

  function initialize(payload) {
    projectId = String(payload.projectId || "").trim();
    sandbox = payload.sandbox === true;

    if (projectId === "") {
      return Promise.reject(fail("invalidParameters", "Xsolla Project ID is empty."));
    }

    if (crazyUser() === null) {
      return Promise.resolve({ products: [], purchases: [], supported: false });
    }

    return userToken(false).catch(function () { return ""; }).then(function (token) {
      return catalog(token).then(function (products) {
        return (token === "" ? Promise.resolve([]) : inventory(token).catch(function () { return []; })).then(function (purchases) {
          return { products: products, purchases: purchases, supported: true };
        });
      });
    });
  }

  Module.EloraSDKExtensions = Module.EloraSDKExtensions || {};
  Module.EloraSDKExtensions.xsolla = {
    actions: {
      initialize: initialize,
      purchase: purchase,
      consume: consume,
      refresh: function () { return owned().then(function (purchases) { return { purchases: purchases }; }); }
    }
  };
})();
