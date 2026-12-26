// ../../../tmp/build/node_modules/@capacitor/core/dist/index.js
var createCapacitorPlatforms = (win) => {
  const defaultPlatformMap = /* @__PURE__ */ new Map();
  defaultPlatformMap.set("web", { name: "web" });
  const capPlatforms = win.CapacitorPlatforms || {
    currentPlatform: { name: "web" },
    platforms: defaultPlatformMap
  };
  const addPlatform2 = (name, platform) => {
    capPlatforms.platforms.set(name, platform);
  };
  const setPlatform2 = (name) => {
    if (capPlatforms.platforms.has(name)) {
      capPlatforms.currentPlatform = capPlatforms.platforms.get(name);
    }
  };
  capPlatforms.addPlatform = addPlatform2;
  capPlatforms.setPlatform = setPlatform2;
  return capPlatforms;
};
var initPlatforms = (win) => win.CapacitorPlatforms = createCapacitorPlatforms(win);
var CapacitorPlatforms = /* @__PURE__ */ initPlatforms(typeof globalThis !== "undefined" ? globalThis : typeof self !== "undefined" ? self : typeof window !== "undefined" ? window : typeof global !== "undefined" ? global : {});
var addPlatform = CapacitorPlatforms.addPlatform;
var setPlatform = CapacitorPlatforms.setPlatform;
var ExceptionCode;
(function(ExceptionCode2) {
  ExceptionCode2["Unimplemented"] = "UNIMPLEMENTED";
  ExceptionCode2["Unavailable"] = "UNAVAILABLE";
})(ExceptionCode || (ExceptionCode = {}));
var CapacitorException = class extends Error {
  constructor(message, code, data) {
    super(message);
    this.message = message;
    this.code = code;
    this.data = data;
  }
};
var getPlatformId = (win) => {
  var _a, _b;
  if (win === null || win === void 0 ? void 0 : win.androidBridge) {
    return "android";
  } else if ((_b = (_a = win === null || win === void 0 ? void 0 : win.webkit) === null || _a === void 0 ? void 0 : _a.messageHandlers) === null || _b === void 0 ? void 0 : _b.bridge) {
    return "ios";
  } else {
    return "web";
  }
};
var createCapacitor = (win) => {
  var _a, _b, _c, _d, _e;
  const capCustomPlatform = win.CapacitorCustomPlatform || null;
  const cap = win.Capacitor || {};
  const Plugins2 = cap.Plugins = cap.Plugins || {};
  const capPlatforms = win.CapacitorPlatforms;
  const defaultGetPlatform = () => {
    return capCustomPlatform !== null ? capCustomPlatform.name : getPlatformId(win);
  };
  const getPlatform = ((_a = capPlatforms === null || capPlatforms === void 0 ? void 0 : capPlatforms.currentPlatform) === null || _a === void 0 ? void 0 : _a.getPlatform) || defaultGetPlatform;
  const defaultIsNativePlatform = () => getPlatform() !== "web";
  const isNativePlatform = ((_b = capPlatforms === null || capPlatforms === void 0 ? void 0 : capPlatforms.currentPlatform) === null || _b === void 0 ? void 0 : _b.isNativePlatform) || defaultIsNativePlatform;
  const defaultIsPluginAvailable = (pluginName) => {
    const plugin = registeredPlugins.get(pluginName);
    if (plugin === null || plugin === void 0 ? void 0 : plugin.platforms.has(getPlatform())) {
      return true;
    }
    if (getPluginHeader(pluginName)) {
      return true;
    }
    return false;
  };
  const isPluginAvailable = ((_c = capPlatforms === null || capPlatforms === void 0 ? void 0 : capPlatforms.currentPlatform) === null || _c === void 0 ? void 0 : _c.isPluginAvailable) || defaultIsPluginAvailable;
  const defaultGetPluginHeader = (pluginName) => {
    var _a2;
    return (_a2 = cap.PluginHeaders) === null || _a2 === void 0 ? void 0 : _a2.find((h) => h.name === pluginName);
  };
  const getPluginHeader = ((_d = capPlatforms === null || capPlatforms === void 0 ? void 0 : capPlatforms.currentPlatform) === null || _d === void 0 ? void 0 : _d.getPluginHeader) || defaultGetPluginHeader;
  const handleError = (err) => win.console.error(err);
  const pluginMethodNoop = (_target, prop, pluginName) => {
    return Promise.reject(`${pluginName} does not have an implementation of "${prop}".`);
  };
  const registeredPlugins = /* @__PURE__ */ new Map();
  const defaultRegisterPlugin = (pluginName, jsImplementations = {}) => {
    const registeredPlugin = registeredPlugins.get(pluginName);
    if (registeredPlugin) {
      console.warn(`Capacitor plugin "${pluginName}" already registered. Cannot register plugins twice.`);
      return registeredPlugin.proxy;
    }
    const platform = getPlatform();
    const pluginHeader = getPluginHeader(pluginName);
    let jsImplementation;
    const loadPluginImplementation = async () => {
      if (!jsImplementation && platform in jsImplementations) {
        jsImplementation = typeof jsImplementations[platform] === "function" ? jsImplementation = await jsImplementations[platform]() : jsImplementation = jsImplementations[platform];
      } else if (capCustomPlatform !== null && !jsImplementation && "web" in jsImplementations) {
        jsImplementation = typeof jsImplementations["web"] === "function" ? jsImplementation = await jsImplementations["web"]() : jsImplementation = jsImplementations["web"];
      }
      return jsImplementation;
    };
    const createPluginMethod = (impl, prop) => {
      var _a2, _b2;
      if (pluginHeader) {
        const methodHeader = pluginHeader === null || pluginHeader === void 0 ? void 0 : pluginHeader.methods.find((m) => prop === m.name);
        if (methodHeader) {
          if (methodHeader.rtype === "promise") {
            return (options) => cap.nativePromise(pluginName, prop.toString(), options);
          } else {
            return (options, callback) => cap.nativeCallback(pluginName, prop.toString(), options, callback);
          }
        } else if (impl) {
          return (_a2 = impl[prop]) === null || _a2 === void 0 ? void 0 : _a2.bind(impl);
        }
      } else if (impl) {
        return (_b2 = impl[prop]) === null || _b2 === void 0 ? void 0 : _b2.bind(impl);
      } else {
        throw new CapacitorException(`"${pluginName}" plugin is not implemented on ${platform}`, ExceptionCode.Unimplemented);
      }
    };
    const createPluginMethodWrapper = (prop) => {
      let remove;
      const wrapper = (...args) => {
        const p = loadPluginImplementation().then((impl) => {
          const fn = createPluginMethod(impl, prop);
          if (fn) {
            const p2 = fn(...args);
            remove = p2 === null || p2 === void 0 ? void 0 : p2.remove;
            return p2;
          } else {
            throw new CapacitorException(`"${pluginName}.${prop}()" is not implemented on ${platform}`, ExceptionCode.Unimplemented);
          }
        });
        if (prop === "addListener") {
          p.remove = async () => remove();
        }
        return p;
      };
      wrapper.toString = () => `${prop.toString()}() { [capacitor code] }`;
      Object.defineProperty(wrapper, "name", {
        value: prop,
        writable: false,
        configurable: false
      });
      return wrapper;
    };
    const addListener = createPluginMethodWrapper("addListener");
    const removeListener = createPluginMethodWrapper("removeListener");
    const addListenerNative = (eventName, callback) => {
      const call = addListener({ eventName }, callback);
      const remove = async () => {
        const callbackId = await call;
        removeListener({
          eventName,
          callbackId
        }, callback);
      };
      const p = new Promise((resolve) => call.then(() => resolve({ remove })));
      p.remove = async () => {
        console.warn(`Using addListener() without 'await' is deprecated.`);
        await remove();
      };
      return p;
    };
    const proxy = new Proxy({}, {
      get(_, prop) {
        switch (prop) {
          // https://github.com/facebook/react/issues/20030
          case "$$typeof":
            return void 0;
          case "toJSON":
            return () => ({});
          case "addListener":
            return pluginHeader ? addListenerNative : addListener;
          case "removeListener":
            return removeListener;
          default:
            return createPluginMethodWrapper(prop);
        }
      }
    });
    Plugins2[pluginName] = proxy;
    registeredPlugins.set(pluginName, {
      name: pluginName,
      proxy,
      platforms: /* @__PURE__ */ new Set([
        ...Object.keys(jsImplementations),
        ...pluginHeader ? [platform] : []
      ])
    });
    return proxy;
  };
  const registerPlugin2 = ((_e = capPlatforms === null || capPlatforms === void 0 ? void 0 : capPlatforms.currentPlatform) === null || _e === void 0 ? void 0 : _e.registerPlugin) || defaultRegisterPlugin;
  if (!cap.convertFileSrc) {
    cap.convertFileSrc = (filePath) => filePath;
  }
  cap.getPlatform = getPlatform;
  cap.handleError = handleError;
  cap.isNativePlatform = isNativePlatform;
  cap.isPluginAvailable = isPluginAvailable;
  cap.pluginMethodNoop = pluginMethodNoop;
  cap.registerPlugin = registerPlugin2;
  cap.Exception = CapacitorException;
  cap.DEBUG = !!cap.DEBUG;
  cap.isLoggingEnabled = !!cap.isLoggingEnabled;
  cap.platform = cap.getPlatform();
  cap.isNative = cap.isNativePlatform();
  return cap;
};
var initCapacitorGlobal = (win) => win.Capacitor = createCapacitor(win);
var Capacitor = /* @__PURE__ */ initCapacitorGlobal(typeof globalThis !== "undefined" ? globalThis : typeof self !== "undefined" ? self : typeof window !== "undefined" ? window : typeof global !== "undefined" ? global : {});
var registerPlugin = Capacitor.registerPlugin;
var Plugins = Capacitor.Plugins;
var WebPlugin = class {
  constructor(config) {
    this.listeners = {};
    this.retainedEventArguments = {};
    this.windowListeners = {};
    if (config) {
      console.warn(`Capacitor WebPlugin "${config.name}" config object was deprecated in v3 and will be removed in v4.`);
      this.config = config;
    }
  }
  addListener(eventName, listenerFunc) {
    let firstListener = false;
    const listeners = this.listeners[eventName];
    if (!listeners) {
      this.listeners[eventName] = [];
      firstListener = true;
    }
    this.listeners[eventName].push(listenerFunc);
    const windowListener = this.windowListeners[eventName];
    if (windowListener && !windowListener.registered) {
      this.addWindowListener(windowListener);
    }
    if (firstListener) {
      this.sendRetainedArgumentsForEvent(eventName);
    }
    const remove = async () => this.removeListener(eventName, listenerFunc);
    const p = Promise.resolve({ remove });
    return p;
  }
  async removeAllListeners() {
    this.listeners = {};
    for (const listener in this.windowListeners) {
      this.removeWindowListener(this.windowListeners[listener]);
    }
    this.windowListeners = {};
  }
  notifyListeners(eventName, data, retainUntilConsumed) {
    const listeners = this.listeners[eventName];
    if (!listeners) {
      if (retainUntilConsumed) {
        let args = this.retainedEventArguments[eventName];
        if (!args) {
          args = [];
        }
        args.push(data);
        this.retainedEventArguments[eventName] = args;
      }
      return;
    }
    listeners.forEach((listener) => listener(data));
  }
  hasListeners(eventName) {
    return !!this.listeners[eventName].length;
  }
  registerWindowListener(windowEventName, pluginEventName) {
    this.windowListeners[pluginEventName] = {
      registered: false,
      windowEventName,
      pluginEventName,
      handler: (event) => {
        this.notifyListeners(pluginEventName, event);
      }
    };
  }
  unimplemented(msg = "not implemented") {
    return new Capacitor.Exception(msg, ExceptionCode.Unimplemented);
  }
  unavailable(msg = "not available") {
    return new Capacitor.Exception(msg, ExceptionCode.Unavailable);
  }
  async removeListener(eventName, listenerFunc) {
    const listeners = this.listeners[eventName];
    if (!listeners) {
      return;
    }
    const index = listeners.indexOf(listenerFunc);
    this.listeners[eventName].splice(index, 1);
    if (!this.listeners[eventName].length) {
      this.removeWindowListener(this.windowListeners[eventName]);
    }
  }
  addWindowListener(handle) {
    window.addEventListener(handle.windowEventName, handle.handler);
    handle.registered = true;
  }
  removeWindowListener(handle) {
    if (!handle) {
      return;
    }
    window.removeEventListener(handle.windowEventName, handle.handler);
    handle.registered = false;
  }
  sendRetainedArgumentsForEvent(eventName) {
    const args = this.retainedEventArguments[eventName];
    if (!args) {
      return;
    }
    delete this.retainedEventArguments[eventName];
    args.forEach((arg) => {
      this.notifyListeners(eventName, arg);
    });
  }
};
var encode = (str) => encodeURIComponent(str).replace(/%(2[346B]|5E|60|7C)/g, decodeURIComponent).replace(/[()]/g, escape);
var decode = (str) => str.replace(/(%[\dA-F]{2})+/gi, decodeURIComponent);
var CapacitorCookiesPluginWeb = class extends WebPlugin {
  async getCookies() {
    const cookies = document.cookie;
    const cookieMap = {};
    cookies.split(";").forEach((cookie) => {
      if (cookie.length <= 0)
        return;
      let [key, value] = cookie.replace(/=/, "CAP_COOKIE").split("CAP_COOKIE");
      key = decode(key).trim();
      value = decode(value).trim();
      cookieMap[key] = value;
    });
    return cookieMap;
  }
  async setCookie(options) {
    try {
      const encodedKey = encode(options.key);
      const encodedValue = encode(options.value);
      const expires = `; expires=${(options.expires || "").replace("expires=", "")}`;
      const path = (options.path || "/").replace("path=", "");
      const domain = options.url != null && options.url.length > 0 ? `domain=${options.url}` : "";
      document.cookie = `${encodedKey}=${encodedValue || ""}${expires}; path=${path}; ${domain};`;
    } catch (error) {
      return Promise.reject(error);
    }
  }
  async deleteCookie(options) {
    try {
      document.cookie = `${options.key}=; Max-Age=0`;
    } catch (error) {
      return Promise.reject(error);
    }
  }
  async clearCookies() {
    try {
      const cookies = document.cookie.split(";") || [];
      for (const cookie of cookies) {
        document.cookie = cookie.replace(/^ +/, "").replace(/=.*/, `=;expires=${(/* @__PURE__ */ new Date()).toUTCString()};path=/`);
      }
    } catch (error) {
      return Promise.reject(error);
    }
  }
  async clearAllCookies() {
    try {
      await this.clearCookies();
    } catch (error) {
      return Promise.reject(error);
    }
  }
};
var CapacitorCookies = registerPlugin("CapacitorCookies", {
  web: () => new CapacitorCookiesPluginWeb()
});
var readBlobAsBase64 = async (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => {
    const base64String = reader.result;
    resolve(base64String.indexOf(",") >= 0 ? base64String.split(",")[1] : base64String);
  };
  reader.onerror = (error) => reject(error);
  reader.readAsDataURL(blob);
});
var normalizeHttpHeaders = (headers = {}) => {
  const originalKeys = Object.keys(headers);
  const loweredKeys = Object.keys(headers).map((k) => k.toLocaleLowerCase());
  const normalized = loweredKeys.reduce((acc, key, index) => {
    acc[key] = headers[originalKeys[index]];
    return acc;
  }, {});
  return normalized;
};
var buildUrlParams = (params, shouldEncode = true) => {
  if (!params)
    return null;
  const output = Object.entries(params).reduce((accumulator, entry) => {
    const [key, value] = entry;
    let encodedValue;
    let item;
    if (Array.isArray(value)) {
      item = "";
      value.forEach((str) => {
        encodedValue = shouldEncode ? encodeURIComponent(str) : str;
        item += `${key}=${encodedValue}&`;
      });
      item.slice(0, -1);
    } else {
      encodedValue = shouldEncode ? encodeURIComponent(value) : value;
      item = `${key}=${encodedValue}`;
    }
    return `${accumulator}&${item}`;
  }, "");
  return output.substr(1);
};
var buildRequestInit = (options, extra = {}) => {
  const output = Object.assign({ method: options.method || "GET", headers: options.headers }, extra);
  const headers = normalizeHttpHeaders(options.headers);
  const type = headers["content-type"] || "";
  if (typeof options.data === "string") {
    output.body = options.data;
  } else if (type.includes("application/x-www-form-urlencoded")) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(options.data || {})) {
      params.set(key, value);
    }
    output.body = params.toString();
  } else if (type.includes("multipart/form-data") || options.data instanceof FormData) {
    const form = new FormData();
    if (options.data instanceof FormData) {
      options.data.forEach((value, key) => {
        form.append(key, value);
      });
    } else {
      for (const key of Object.keys(options.data)) {
        form.append(key, options.data[key]);
      }
    }
    output.body = form;
    const headers2 = new Headers(output.headers);
    headers2.delete("content-type");
    output.headers = headers2;
  } else if (type.includes("application/json") || typeof options.data === "object") {
    output.body = JSON.stringify(options.data);
  }
  return output;
};
var CapacitorHttpPluginWeb = class extends WebPlugin {
  /**
   * Perform an Http request given a set of options
   * @param options Options to build the HTTP request
   */
  async request(options) {
    const requestInit = buildRequestInit(options, options.webFetchExtra);
    const urlParams = buildUrlParams(options.params, options.shouldEncodeUrlParams);
    const url = urlParams ? `${options.url}?${urlParams}` : options.url;
    const response = await fetch(url, requestInit);
    const contentType = response.headers.get("content-type") || "";
    let { responseType = "text" } = response.ok ? options : {};
    if (contentType.includes("application/json")) {
      responseType = "json";
    }
    let data;
    let blob;
    switch (responseType) {
      case "arraybuffer":
      case "blob":
        blob = await response.blob();
        data = await readBlobAsBase64(blob);
        break;
      case "json":
        data = await response.json();
        break;
      case "document":
      case "text":
      default:
        data = await response.text();
    }
    const headers = {};
    response.headers.forEach((value, key) => {
      headers[key] = value;
    });
    return {
      data,
      headers,
      status: response.status,
      url: response.url
    };
  }
  /**
   * Perform an Http GET request given a set of options
   * @param options Options to build the HTTP request
   */
  async get(options) {
    return this.request(Object.assign(Object.assign({}, options), { method: "GET" }));
  }
  /**
   * Perform an Http POST request given a set of options
   * @param options Options to build the HTTP request
   */
  async post(options) {
    return this.request(Object.assign(Object.assign({}, options), { method: "POST" }));
  }
  /**
   * Perform an Http PUT request given a set of options
   * @param options Options to build the HTTP request
   */
  async put(options) {
    return this.request(Object.assign(Object.assign({}, options), { method: "PUT" }));
  }
  /**
   * Perform an Http PATCH request given a set of options
   * @param options Options to build the HTTP request
   */
  async patch(options) {
    return this.request(Object.assign(Object.assign({}, options), { method: "PATCH" }));
  }
  /**
   * Perform an Http DELETE request given a set of options
   * @param options Options to build the HTTP request
   */
  async delete(options) {
    return this.request(Object.assign(Object.assign({}, options), { method: "DELETE" }));
  }
};
var CapacitorHttp = registerPlugin("CapacitorHttp", {
  web: () => new CapacitorHttpPluginWeb()
});

// src/net.js
var SongSaver = registerPlugin("SongSaver");
var wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
var pending = /* @__PURE__ */ new Map();
var nextRequestId = 1;
var helperPromise = null;
window.addEventListener("message", (event) => {
  const data = event.data;
  if (event.origin !== location.origin || !data || data.type !== "songbridge-response") return;
  const waiter = pending.get(data.id);
  if (!waiter) return;
  pending.delete(data.id);
  if (data.error) waiter.reject(new Error(data.error));
  else waiter.resolve(data);
});
function helperReady() {
  if (!helperPromise) {
    helperPromise = new Promise((resolve) => {
      const onMessage = (event) => {
        if (event.origin === location.origin && event.data?.type === "songbridge-ready") finish(true);
      };
      const finish = (value) => {
        window.removeEventListener("message", onMessage);
        resolve(value);
      };
      window.addEventListener("message", onMessage);
      window.postMessage({ type: "songbridge-ping" }, location.origin);
      setTimeout(() => finish(false), 900);
    });
  }
  return helperPromise;
}
function helperRequest(url, method, headers, body) {
  return new Promise((resolve, reject) => {
    const id = nextRequestId++;
    pending.set(id, { resolve, reject });
    window.postMessage({ type: "songbridge-request", id, url, method, headers, body }, location.origin);
  });
}
var EMPTY_BODY_STATUSES = /* @__PURE__ */ new Set([101, 204, 205, 304]);
function isNativeApp() {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}
function base64ToBytes(text) {
  const binary = atob(text || "");
  const bytes = new Uint8Array(binary.length);
  for (let i2 = 0; i2 < binary.length; i2++) bytes[i2] = binary.charCodeAt(i2);
  return bytes;
}
async function nativeRequest(url, method, headers, body) {
  const options = { url, method, headers: headers || {}, responseType: "arraybuffer", connectTimeout: 15e3, readTimeout: 6e4 };
  if (body != null) {
    const type = Object.entries(headers || {}).find(([name]) => name.toLowerCase() === "content-type")?.[1] || "";
    if (typeof body === "string") options.data = /json/i.test(type) ? JSON.parse(body) : body;
    else options.data = new TextDecoder().decode(body);
  }
  const reply = await CapacitorHttp.request(options);
  const bytes = base64ToBytes(typeof reply.data === "string" ? reply.data : "");
  return new Response(EMPTY_BODY_STATUSES.has(reply.status) ? null : bytes, { status: reply.status, headers: reply.headers || {} });
}
async function saveToDownloads(blob, filename) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i2 = 0; i2 < bytes.length; i2 += 32768) binary += String.fromCharCode(...bytes.subarray(i2, i2 + 32768));
  await SongSaver.save({ name: filename, data: btoa(binary) });
}
function withTimeout(promise, ms) {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("timed out")), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}
async function deviceFetch(url, init = {}) {
  if (isNativeApp()) return nativeRequest(url, (init.method || "GET").toUpperCase(), init.headers, init.body);
  return fetch(url, init);
}
async function fetchJsonDirect(url, timeoutMs = 6e3) {
  const controller = new AbortController();
  try {
    return await withTimeout((async () => {
      const response = await deviceFetch(url, { signal: controller.signal });
      if (!response.ok) {
        let detail = "";
        try {
          const body = await response.json();
          detail = body?.message || body?.error?.message || (typeof body?.error === "string" ? body.error : "");
        } catch {
        }
        throw new Error(String(detail || `HTTP ${response.status}`).slice(0, 100));
      }
      return response.json();
    })(), timeoutMs);
  } catch (error) {
    controller.abort();
    throw new Error(error?.name === "AbortError" ? "timed out" : error?.message || "network error");
  }
}
async function fetchBytesDirect(url, onFraction, { sizeHint = 0, timeoutMs = 18e4 } = {}) {
  const controller = new AbortController();
  try {
    return await withTimeout((async () => {
      const response = await deviceFetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const total = Number(response.headers.get("content-length")) || sizeHint;
      if (!response.body?.getReader) {
        const whole = new Uint8Array(await response.arrayBuffer());
        onFraction?.(1);
        return whole;
      }
      const reader = response.body.getReader();
      const parts = [];
      let received = 0;
      for (; ; ) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        received += value.length;
        if (total) onFraction?.(Math.min(received / total, 1));
      }
      const bytes = new Uint8Array(received);
      let offset = 0;
      for (const part of parts) {
        bytes.set(part, offset);
        offset += part.length;
      }
      return bytes;
    })(), timeoutMs);
  } catch (error) {
    controller.abort();
    throw new Error(error?.name === "AbortError" ? "timed out" : error?.message || "network error");
  }
}
async function fetchBlobDirect(url, timeoutMs = 1e4) {
  const response = await withTimeout(deviceFetch(url), timeoutMs);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.blob();
}
async function proxiedFetch(input, init = {}) {
  const isRequest = typeof Request !== "undefined" && input instanceof Request;
  const url = isRequest ? input.url : String(input);
  const method = (init.method || (isRequest ? input.method : "GET")).toUpperCase();
  const headers = new Headers(isRequest ? input.headers : void 0);
  if (init.headers) new Headers(init.headers).forEach((value, key) => headers.set(key, value));
  const headerObject = {};
  headers.forEach((value, key) => {
    headerObject[key] = value;
  });
  let body;
  if (method !== "GET" && method !== "HEAD") {
    if (init.body != null) body = init.body;
    else if (isRequest) body = await input.clone().arrayBuffer();
  }
  if (isNativeApp()) {
    try {
      return await nativeRequest(url, method, headerObject, body);
    } catch {
    }
  }
  if (await helperReady()) {
    try {
      const reply = await helperRequest(url, method, headerObject, body);
      return new Response(EMPTY_BODY_STATUSES.has(reply.status) ? null : reply.body, {
        status: reply.status,
        headers: reply.headers
      });
    } catch {
    }
  }
  const target = new URL("/proxy", location.origin);
  target.searchParams.set("url", url);
  target.searchParams.set("headers", JSON.stringify(headerObject));
  return fetch(target, { method, body });
}
async function checked(url, headers) {
  const response = await proxiedFetch(url, { headers });
  if (!response.ok) throw new Error(`Request failed (HTTP ${response.status})`);
  return response;
}
var fetchText = async (url, headers) => (await checked(url, headers)).text();
var fetchJson = async (url, headers) => (await checked(url, headers)).json();

// src/matching.js
var FORBIDDEN_WORDS = [
  "bassboosted",
  "remix",
  "remastered",
  "remaster",
  "reverb",
  "bassboost",
  "live",
  "acoustic",
  "8daudio",
  "concert",
  "acapella",
  "slowed",
  "instrumental",
  "cover",
  "karaoke"
];
var ARTIST_JOIN_WORDS = ["feat", "ft", "featuring", "with", "mit", "x", "and", "und", "vs"];
function slugify(text) {
  return String(text ?? "").normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
}
function ratio(a2, b) {
  if (a2 == null || b == null) return 0;
  const x = Array.isArray(a2) ? a2 : [...a2];
  const y = Array.isArray(b) ? b : [...b];
  const total = x.length + y.length;
  if (total === 0) return 100;
  let previous = new Array(y.length + 1).fill(0);
  for (let i2 = 1; i2 <= x.length; i2++) {
    const current = new Array(y.length + 1).fill(0);
    for (let j = 1; j <= y.length; j++) {
      current[j] = x[i2 - 1] === y[j - 1] ? previous[j - 1] + 1 : Math.max(previous[j], current[j - 1]);
    }
    previous = current;
  }
  return 2 * previous[y.length] / total * 100;
}
var containsWords = (slugWords, slugString) => !!slugWords && `-${slugString}-`.includes(`-${slugWords}-`);
var replaceFirst = (text, find, withText) => text.replace(find, () => withText);
var stableSortBy = (list, key, descending) => list.map((value, index) => ({ value, index, k: key(value) })).sort((p, q) => (descending ? q.k - p.k : p.k - q.k) || p.index - q.index).map((entry) => entry.value);
function createSongTitle(name, artists) {
  return artists.length >= 1 ? `${artists.join(", ")} - ${name}` : name;
}
function basedSort(strings, basedOn) {
  const sortedStrings = [...strings].sort();
  const sortedBase = [...basedOn].sort();
  const position = new Map(sortedBase.map((value, index) => [value, index]));
  const ordered = stableSortBy(sortedStrings, (s2) => position.has(s2) ? position.get(s2) : -1, true);
  return [ordered, sortedBase.reverse()];
}
function fillString(strings, mainString, stringToCheck) {
  let result = mainString;
  let testString = result.replaceAll("-", "");
  const simpleTest = stringToCheck.replaceAll("-", "");
  for (const text of strings) {
    const slug = slugify(text).replaceAll("-", "");
    if (slug && simpleTest.includes(slug) && !testString.includes(slug)) {
      result += `-${slug}`;
      testString += slug;
    }
  }
  return result;
}
function createCleanString(words, text, sort = false, joinWith = "-") {
  const base = slugify(text).replaceAll("-", "");
  const final = [];
  for (const word of words) {
    const slug = slugify(word).replaceAll("-", "");
    if (base.includes(slug)) continue;
    final.push(slug);
  }
  if (sort) final.sort();
  return final.join(joinWith);
}
function createMatchStrings(song, result) {
  const slugSongName = slugify(song.name);
  const slugSongTitle = slugify(createSongTitle(song.name, song.artists));
  let test1 = slugify(result.name);
  let test2 = result.verified ? slugSongName : slugSongTitle;
  test1 = fillString(song.artists, test1, test2);
  test2 = fillString(song.artists, test2, test1);
  const [list1, list2] = basedSort(test1.split("-"), test2.split("-"));
  return [list1.join("-"), list2.join("-")];
}
function calcMainArtistMatch(song, result) {
  if (!result.artists?.length) return 0;
  const songArtists = song.artists.map(slugify);
  const resultArtists = result.artists.map(slugify);
  const [sortedSong, sortedResult] = basedSort(songArtists, resultArtists);
  const slugSongMain = slugify(song.artists[0]);
  const slugResultMain = sortedResult[0];
  if (song.artists.length > 1 && result.artists.length === 1) {
    let leftover = `-${slugResultMain}-`;
    for (const artist of [...sortedSong].sort((a2, b) => b.length - a2.length)) {
      if (artist) leftover = replaceFirst(leftover, `-${artist}-`, "-");
    }
    const leftoverWords = leftover.split("-").filter((w) => w && !ARTIST_JOIN_WORDS.includes(w));
    if (containsWords(slugSongMain, slugResultMain) && !leftoverWords.length) return 100;
    const spelling = ratio(slugSongMain.replaceAll("-", ""), slugResultMain.replaceAll("-", ""));
    return spelling >= 85 ? spelling : 0;
  }
  let match = ratio(slugSongMain, slugResultMain);
  if (match < 50 && songArtists.length > 1) {
    for (const a2 of songArtists.slice(0, 2)) {
      for (const b of sortedResult.slice(0, 2)) match = Math.max(match, ratio(a2, b));
    }
  }
  return match;
}
function calcArtistsMatch(song, result) {
  if (song.artists.length === 1 || !result.artists?.length) return 0;
  if (result.artists.length === 1) {
    const slugResultArtist = slugify(result.artists[0]);
    const slugResultName = slugify(result.name);
    const slugSongName = slugify(song.name.split(/\s(?:[(\[]\s*(?:feat|ft|featuring|with)\b|(?:feat|ft|featuring)\b)/i)[0]);
    let slugTitleArtists;
    if (containsWords(slugSongName, slugResultName)) {
      slugTitleArtists = replaceFirst(`-${slugResultName}-`, `-${slugSongName}-`, "-");
    } else {
      const words = slugResultName.split("-");
      let joinIndex = words.findIndex((w) => ARTIST_JOIN_WORDS.includes(w));
      if (joinIndex === -1) joinIndex = words.length;
      slugTitleArtists = words.slice(joinIndex + 1).join("-");
    }
    const slugMain = slugify(song.artists[0]);
    const otherArtists = replaceFirst(`-${slugResultArtist}-`, `-${slugMain}-`, "-");
    const otherTitleArtists = replaceFirst(`-${slugTitleArtists}-`, `-${slugMain}-`, "-");
    let found = 0;
    for (const artist of song.artists.slice(1).map(slugify)) {
      if (containsWords(slugMain, artist)) {
        found += containsWords(artist, slugResultArtist) || containsWords(artist, slugTitleArtists) ? 1 : 0;
      } else {
        found += containsWords(artist, otherArtists) || containsWords(artist, otherTitleArtists) ? 1 : 0;
      }
    }
    return found / (song.artists.length - 1) * 100;
  }
  let [list1, list2] = basedSort(song.artists.map(slugify), result.artists.map(slugify));
  list1 = list1.slice(1);
  list2 = list2.slice(1);
  let total = 0;
  const length = Math.max(list1.length, list2.length);
  for (let i2 = 0; i2 < length; i2++) total += ratio(list1[i2], list2[i2]);
  return total / list1.length;
}
function artistsMatchFixup1(song, result, score) {
  if (result.verified || score > 50) return score;
  const channelMatch = ratio(slugify(song.artists[0]), result.artists?.length ? slugify(result.artists.join(", ")) : "");
  score = Math.max(score, channelMatch);
  if (score <= 70) {
    const resultName = slugify(result.name).replaceAll("-", "");
    let hits = 0;
    for (const artist of song.artists) if (resultName.includes(slugify(artist).replaceAll("-", ""))) hits += 1;
    score = Math.max(score, hits / song.artists.length * 100);
  }
  if (score <= 70) {
    const words1 = song.artists.flatMap((artist) => slugify(artist).split("-"));
    const words2 = (result.artists || []).flatMap((artist) => slugify(artist).split("-"));
    score = Math.max(score, ratio(words1, words2));
  }
  return score;
}
function artistsMatchFixup2(song, result, score) {
  if (score > 70 || !result.verified) return score;
  const slugSongName = slugify(song.name);
  const slugResultName = slugify(result.name);
  const hasMainArtist = score / (song.artists.length > 1 ? 2 : 1) > 50;
  const [, matchString2] = createMatchStrings(song, result);
  for (const artist of song.artists.slice(hasMainArtist ? 1 : 0)) {
    if (matchString2.replaceAll("-", "").includes(slugify(artist).replaceAll("-", ""))) score += 5;
  }
  if (score <= 70) {
    const list1 = createCleanString(song.artists, slugSongName, true);
    const list2 = createCleanString(result.artists?.length ? result.artists : [result.author], slugResultName, true);
    score = Math.max(score, ratio(list1, list2));
  }
  return score;
}
function artistsMatchFixup3(song, result, score) {
  if (score > 70 || !result.artists?.length || result.artists.length > 1 || song.artists.length === 1) return score;
  const fixup = ratio(slugify(result.name), slugify(createSongTitle(song.name, [song.artists[0]])));
  if (fixup >= 80) score = (score + fixup) / 2;
  return Math.min(score, 100);
}
function calcNameMatch(song, result) {
  const [matchString1, matchString2] = createMatchStrings(song, result);
  const [resultWords, songWords] = basedSort(slugify(result.name).split("-"), slugify(song.name).split("-"));
  let nameMatch = ratio(resultWords.join("-"), songWords.join("-"));
  if (nameMatch <= 75) nameMatch = Math.max(nameMatch, ratio(matchString1, matchString2));
  return nameMatch;
}
function calcTimeMatch(song, result) {
  if (!song.duration || !result.duration) return 100;
  return Math.exp(-0.1 * Math.abs(song.duration - result.duration)) * 100;
}
function calcAlbumMatch(song, result) {
  if (!result.album || !song.album) return 0;
  return ratio(slugify(song.album), slugify(result.album));
}
function checkCommonWord(song, result) {
  const toCheck = slugify(result.name).replaceAll("-", "");
  return slugify(song.name).split("-").some((word) => word !== "" && toCheck.includes(word));
}
function forbiddenWordsIn(song, result) {
  const songName = slugify(song.name).replaceAll("-", "");
  const toCheck = slugify(result.name).replaceAll("-", "");
  return FORBIDDEN_WORDS.filter((word) => toCheck.includes(word) && !songName.includes(word));
}
function orderResults(results, song) {
  const scored = [];
  for (const result of results) {
    if (!checkCommonWord(song, result)) continue;
    let artistsMatch = calcMainArtistMatch(song, result) + calcArtistsMatch(song, result);
    artistsMatch /= song.artists.length > 1 ? 2 : 1;
    artistsMatch = artistsMatchFixup1(song, result, artistsMatch);
    artistsMatch = artistsMatchFixup2(song, result, artistsMatch);
    artistsMatch = artistsMatchFixup3(song, result, artistsMatch);
    let nameMatch = calcNameMatch(song, result);
    nameMatch -= 15 * forbiddenWordsIn(song, result).length;
    const albumMatch = calcAlbumMatch(song, result);
    const timeMatch = calcTimeMatch(song, result);
    if (nameMatch <= 60) continue;
    if (artistsMatch < 70) continue;
    let average = (artistsMatch + nameMatch) / 2;
    if (result.verified && result.album && albumMatch <= 80) average = (average + albumMatch) / 2;
    if (timeMatch < 25) continue;
    if (timeMatch < 50 && average < 75) continue;
    if (average <= 85 || timeMatch < 0) average = (average + timeMatch) / 2;
    scored.push({ result, score: Math.min(average, 100) });
  }
  return scored;
}
function pickBest(scored) {
  if (!scored.length) return null;
  const sorted = [...scored].sort((a2, b) => b.score - a2.score);
  const close = sorted.filter((entry) => sorted[0].score - entry.score <= 8);
  if (close.length === 1) return close[0];
  const views = close.map((entry) => Number(entry.result.views) || 0);
  const highest = Math.max(...views);
  const lowest = Math.min(...views);
  if (highest === 0 || highest === lowest) return close[0];
  return close.map((entry, index) => ({
    ...entry,
    score: Math.min(entry.score + (views[index] - lowest) / (highest - lowest) * 15, 100)
  })).reduce((a2, b) => b.score > a2.score ? b : a2);
}
function looseMatch(results, song) {
  let best = null;
  for (const result of results) {
    if (!checkCommonWord(song, result)) continue;
    if (forbiddenWordsIn(song, result).length) continue;
    if (song.duration && result.duration && Math.abs(song.duration - result.duration) > 20) continue;
    const resultText = slugify(`${result.name} ${(result.artists || []).join(" ")} ${result.author}`).replaceAll("-", "");
    const artistHit = song.artists.some((artist) => {
      const slug = slugify(artist).replaceAll("-", "");
      return slug && resultText.includes(slug);
    });
    const score = calcNameMatch(song, result) * 0.5 + calcTimeMatch(song, result) * 0.3 + (result.verified ? 10 : 0) + (artistHit ? 10 : 0);
    if (!best || score > best.score) best = { result, score };
  }
  return best;
}

// src/sources.js
var YOUTUBE_API_KEY = typeof window !== "undefined" && window.APP_CONFIG && window.APP_CONFIG.youtubeApiKey || "";
var UserError = class extends Error {
};
var YOUTUBE_LIBRARY = "https://cdn.jsdelivr.net/npm/youtubei.js@18.3.0/bundle/browser.js";
var MAX_PLAYLIST_SONGS = 100;
var YOUTUBE_HOSTS = /* @__PURE__ */ new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"]);
var SPOTIFY_HOSTS = /* @__PURE__ */ new Set(["open.spotify.com"]);
var BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
function parseLink(raw) {
  let url;
  try {
    url = new URL(String(raw).trim());
  } catch {
    throw new UserError("That does not look like a link.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new UserError("That does not look like a link.");
  const host = url.hostname.toLowerCase();
  if (SPOTIFY_HOSTS.has(host)) {
    const match = url.pathname.match(/\/(track|playlist)\/([A-Za-z0-9]+)/);
    if (!match) throw new UserError("Only Spotify song and playlist links are supported.");
    return { kind: `spotify-${match[1]}`, id: match[2] };
  }
  if (YOUTUBE_HOSTS.has(host)) {
    let videoId = "";
    if (host === "youtu.be") videoId = url.pathname.split("/")[1] || "";
    else if (url.pathname === "/watch") videoId = url.searchParams.get("v") || "";
    else videoId = (url.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{11})/) || [])[1] || "";
    if (/^[\w-]{11}$/.test(videoId)) return { kind: "youtube-video", id: videoId };
    const list = url.searchParams.get("list");
    if (list && /^[\w-]+$/.test(list)) return { kind: "youtube-playlist", id: list };
    throw new UserError("This does not look like a YouTube video or playlist link.");
  }
  throw new UserError("Please enter a Spotify, YouTube, or YouTube Music link.");
}
var youtubePromise = null;
var youtubePlayerPromise = null;
function createSession(retrievePlayer) {
  return (async () => {
    const { Innertube } = await import(YOUTUBE_LIBRARY);
    return Innertube.create({ fetch: proxiedFetch, retrieve_player: retrievePlayer });
  })();
}
function getYouTube() {
  if (!youtubePromise) {
    youtubePromise = createSession(false).catch((error) => {
      youtubePromise = null;
      throw error;
    });
  }
  return youtubePromise;
}
function getYouTubeWithPlayer() {
  if (!youtubePlayerPromise) {
    youtubePlayerPromise = createSession(true).catch((error) => {
      youtubePlayerPromise = null;
      throw error;
    });
  }
  return youtubePlayerPromise;
}
var NOISE = /\s*[(\[]\s*(?:official|lyrics?|lyric video|audio|video|music video|visuali[sz]er|hd|hq|4k|remaster(?:ed)?|explicit)[^)\]]*[)\]]/gi;
function cleanTitle(rawTitle, channel) {
  let title = String(rawTitle || "Unknown title").replace(NOISE, "").replace(/\s+/g, " ").trim();
  let artist = String(channel || "").replace(/\s*-\s*Topic$/i, "").replace(/VEVO$/i, "").trim();
  const parts = title.split(/\s+[-–—]\s+/);
  if (parts.length >= 2 && parts[0].length < 60) {
    artist = parts[0].trim();
    title = parts.slice(1).join(" - ").trim();
  }
  return { title: title || String(rawTitle), artist: artist || "Unknown artist" };
}
function makeSong({ rawTitle, channel, videoId = "", duration = 0, album = "", year = "", coverUrl = "" }) {
  const { title, artist } = cleanTitle(rawTitle, channel);
  return {
    title,
    artist,
    album,
    year,
    duration,
    videoId,
    coverUrl: coverUrl || (videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : ""),
    lyrics: void 0
  };
}
async function getYouTubeVideo(videoId) {
  const watchUrl = encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`);
  const oembedUrl = `https://www.youtube.com/oembed?url=${watchUrl}&format=json`;
  let details = null;
  try {
    const data = await fetchJsonDirect(oembedUrl, 6e3);
    if (data.title) details = { title: data.title, author: data.author_name };
  } catch {
  }
  if (!details) {
    try {
      const data = await pipedStreams(videoId);
      if (data.title) details = { title: data.title, author: data.uploader, duration: data.duration };
    } catch {
    }
  }
  if (!details) {
    try {
      const yt = await getYouTube();
      for (const options of [{ client: "ANDROID_VR" }, void 0]) {
        try {
          const info = await yt.getBasicInfo(videoId, options);
          if (info.basic_info?.title) {
            details = info.basic_info;
            break;
          }
        } catch {
        }
      }
    } catch {
    }
  }
  if (!details) {
    try {
      const data = await fetchJson(oembedUrl);
      if (data.title) details = { title: data.title, author: data.author_name };
    } catch {
    }
  }
  if (details?.title) {
    return makeSong({
      rawTitle: details.title,
      channel: details.author,
      videoId,
      duration: Number(details.duration) || 0
    });
  }
  return {
    title: `YouTube video ${videoId}`,
    artist: "",
    album: "",
    year: "",
    duration: 0,
    videoId,
    coverUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    lyrics: void 0,
    noMetadata: true,
    note: "Could not read the song name and artist. The download may still work."
  };
}
async function getYouTubePlaylist(listId) {
  try {
    return await pipedPlaylist(listId);
  } catch {
  }
  const yt = await getYouTube();
  let playlist = await yt.getPlaylist(listId);
  const title = playlist.info?.title || "Your playlist";
  const songs2 = [];
  const take = (items) => {
    for (const item of items || []) {
      const videoId = item.id || item.video_id || item.content_id;
      const rawTitle = item.title?.text || item.metadata?.title?.text || "";
      if (!/^[\w-]{11}$/.test(videoId || "") || !rawTitle || /^\[(Deleted|Private) video\]$/i.test(rawTitle)) continue;
      songs2.push(makeSong({
        rawTitle,
        channel: item.author?.name || "",
        videoId,
        duration: Number(item.duration?.seconds) || 0
      }));
    }
  };
  take(playlist.items);
  while (songs2.length < MAX_PLAYLIST_SONGS && playlist.has_continuation) {
    playlist = await playlist.getContinuation();
    take(playlist.items);
  }
  if (!songs2.length) throw new UserError("No songs were found in this playlist.");
  return { title, songs: songs2.slice(0, MAX_PLAYLIST_SONGS) };
}
function describeError(error) {
  const message = String(error?.message || error || "").replace(/https?:\/\/\S+/g, "\u2026");
  const info = typeof error?.info === "string" ? " - " + error.info.replace(/\s+/g, " ").slice(0, 140) : "";
  return (message + info).slice(0, 520);
}
var PIPED_SERVERS = [
  "https://pipedapi.adminforge.de",
  "https://api.piped.private.coffee",
  "https://pipedapi.reallyaweso.me",
  "https://pipedapi.ducks.party",
  "https://pipedapi.drgns.space",
  "https://pipedapi.owo.si",
  "https://piped-api.privacy.com.de",
  "https://api.piped.yt"
];
function withTopicArtist(result) {
  const match = /^(.*?)\s*-\s*Topic$/i.exec(result.author || "");
  return match && !result.artists ? { ...result, artists: [match[1].trim()] } : result;
}
async function searchDataApi(query) {
  const params = new URLSearchParams({
    part: "snippet",
    type: "video",
    videoCategoryId: "10",
    maxResults: "10",
    q: query,
    key: YOUTUBE_API_KEY
  });
  const data = await fetchJsonDirect(`https://www.googleapis.com/youtube/v3/search?${params}`);
  return (data.items || []).filter((item) => item.id?.videoId).map((item) => withTopicArtist({
    id: item.id.videoId,
    name: item.snippet?.title || "",
    artists: null,
    author: item.snippet?.channelTitle || "",
    duration: 0,
    verified: false,
    album: null,
    views: null
  }));
}
var pipedServer = null;
async function pipedJson(path, timeoutMs = 9e3) {
  const others = PIPED_SERVERS.filter((server) => server !== pipedServer).sort(() => Math.random() - 0.5);
  const servers = [pipedServer, ...others].filter(Boolean).slice(0, 5);
  let lastError = null;
  for (const server of servers) {
    try {
      const data = await fetchJsonDirect(`${server}${path}`, timeoutMs);
      if (data?.error) throw new Error(String(data.message || data.error).slice(0, 100));
      pipedServer = server;
      return data;
    } catch (error) {
      lastError = error;
      if (pipedServer === server) pipedServer = null;
    }
  }
  throw lastError || new Error("no server answered");
}
var pipedStreams = (videoId) => pipedJson(`/streams/${videoId}`);
async function pipedPlaylist(listId) {
  const data = await pipedJson(`/playlists/${listId}`, 12e3);
  const songs2 = [];
  for (const item of data.relatedStreams || []) {
    const videoId = new URLSearchParams(String(item.url || "").split("?")[1] || "").get("v") || "";
    if (!/^[\w-]{11}$/.test(videoId) || !item.title || /^\[(Deleted|Private) video\]$/i.test(item.title)) continue;
    songs2.push(makeSong({
      rawTitle: item.title,
      channel: item.uploaderName || "",
      videoId,
      duration: Math.max(0, Number(item.duration) || 0)
    }));
  }
  if (!songs2.length) throw new Error("the playlist was empty");
  return { title: data.name || "Your playlist", songs: songs2.slice(0, MAX_PLAYLIST_SONGS) };
}
async function pipedSearch(query, filter) {
  const others = PIPED_SERVERS.filter((server) => server !== pipedServer).sort(() => Math.random() - 0.5);
  const servers = [pipedServer, ...others].filter(Boolean).slice(0, 5);
  let lastError = null;
  for (const server of servers) {
    try {
      const data = await fetchJsonDirect(`${server}/search?${new URLSearchParams({ q: query, filter })}`);
      pipedServer = server;
      const verified = filter === "music_songs";
      return (data.items || []).filter((item) => item.type === "stream" && typeof item.title === "string" && typeof item.uploaderName === "string").map((item) => withTopicArtist({
        id: new URLSearchParams(String(item.url || "").split("?")[1] || "").get("v") || "",
        name: item.title,
        artists: verified ? [item.uploaderName] : null,
        author: item.uploaderName,
        duration: typeof item.duration === "number" ? Math.max(0, item.duration) : 0,
        verified,
        album: null,
        views: Number.isFinite(Number(item.views)) ? Number(item.views) : null
      })).filter((item) => /^[\w-]{11}$/.test(item.id));
    } catch (error) {
      lastError = error;
      if (pipedServer === server) pipedServer = null;
    }
  }
  throw lastError || new Error("no server answered");
}
async function musicSearch(query, type) {
  const yt = await getYouTube();
  const results = await yt.music.search(query, { type });
  const found = [];
  for (const shelf of results.contents || []) {
    for (const item of shelf.contents || []) {
      const artists = (item.artists || []).map((artist) => artist.name).filter(Boolean);
      if (!/^[\w-]{11}$/.test(item.id || "") || !artists.length) continue;
      found.push({
        id: item.id,
        name: String(item.title || ""),
        artists,
        author: artists[0],
        duration: Number(item.duration?.seconds) || 0,
        verified: type === "song",
        album: item.album?.name || null,
        views: null
      });
    }
  }
  return found;
}
async function webSearch(query) {
  const yt = await getYouTube();
  const results = await yt.search(query, { type: "video" });
  return (results.results || []).filter((node) => /^[\w-]{11}$/.test(node.video_id || "")).map((node) => withTopicArtist({
    id: node.video_id,
    name: node.title?.text || "",
    artists: null,
    author: node.author?.name || "",
    duration: Number(node.duration?.seconds) || 0,
    verified: false,
    album: null,
    views: null
  }));
}
function searchProviders() {
  if (isNativeApp()) {
    return [
      { name: "YouTube Music", passes: [(q) => musicSearch(q, "song"), (q) => musicSearch(q, "video")] },
      { name: "YouTube", passes: [webSearch] },
      { name: "Piped", passes: [(q) => pipedSearch(q, "music_songs"), (q) => pipedSearch(q, "music_videos")] }
    ];
  }
  const providers = [];
  if (YOUTUBE_API_KEY) providers.push({ name: "YouTube API", passes: [searchDataApi] });
  providers.push(
    { name: "Piped", passes: [(q) => pipedSearch(q, "music_songs"), (q) => pipedSearch(q, "music_videos")] },
    { name: "YouTube Music", passes: [(q) => musicSearch(q, "song"), (q) => musicSearch(q, "video")] },
    { name: "YouTube", passes: [webSearch] }
  );
  return providers;
}
function rememberedMatch(songId, newValue) {
  const key = `ytmatch2:${songId}`;
  try {
    if (newValue) {
      localStorage.setItem(key, JSON.stringify(newValue));
      return newValue;
    }
    return JSON.parse(localStorage.getItem(key) || "null");
  } catch {
    return null;
  }
}
var searchGate = Promise.resolve();
function waitForTurn(pauseMs = 400) {
  const turn = searchGate.then(() => wait(pauseMs));
  searchGate = turn.catch(() => {
  });
  return turn;
}
var splitArtists = (text) => String(text || "").split(/,\s+/).map((name) => name.trim()).filter(Boolean);
async function findOnYouTube(song) {
  const remembered = song.id ? rememberedMatch(song.id) : null;
  if (remembered?.id) return remembered;
  if (song.titleOnly) {
    await waitForTurn();
    let results;
    try {
      results = await pipedSearch(song.title, "music_songs");
    } catch (error) {
      throw new UserError(`Could not look this song up on YouTube. (${describeError(error)})`);
    }
    const wantedName = slugify(song.title);
    const ranked = results.map((r2) => ({ r: r2, similarity: ratio(slugify(r2.name), wantedName) })).filter((entry) => entry.similarity >= 80);
    if (!ranked.length) throw new UserError("No good match was found for this song on YouTube. You can paste its YouTube link instead.");
    const top = ranked.reduce((a2, b) => b.similarity > a2.similarity ? b : a2);
    return { id: top.r.id, duration: top.r.duration, artist: top.r.artists?.[0] || top.r.author, label: top.r.name };
  }
  const wanted = {
    name: song.title,
    artists: splitArtists(song.artist).length ? splitArtists(song.artist) : [song.artist || "Unknown artist"],
    album: song.album,
    duration: song.duration
  };
  const query = createSongTitle(wanted.name, wanted.artists).toLowerCase();
  await waitForTurn();
  const failures = [];
  const everything = [];
  let sawResults = false;
  for (const provider of searchProviders()) {
    const scored = [];
    for (const pass of provider.passes) {
      let results;
      try {
        results = await pass(query);
      } catch (error) {
        failures.push(`${provider.name}: ${describeError(error)}`);
        break;
      }
      if (results.length) {
        sawResults = true;
        everything.push(...results);
      }
      const best = pickBest(orderResults(results, wanted));
      if (best && best.score >= 80 && best.result.verified) return keepMatch(song, best);
      scored.push(...orderResults(results, wanted));
    }
    if (scored.length) return keepMatch(song, pickBest(scored));
  }
  if (sawResults) {
    const guess = looseMatch(everything, wanted);
    if (guess) return keepMatch(song, guess);
    throw new UserError("No good match was found for this song on YouTube. You can paste its YouTube link instead.");
  }
  throw new UserError(
    "Could not search YouTube for this song. You can paste its YouTube link instead. (" + failures.join(" | ").slice(0, 400) + ")"
  );
}
function keepMatch(song, best) {
  const match = {
    id: best.result.id,
    duration: best.result.duration,
    label: [best.result.name, best.result.author].filter(Boolean).join(" - ").slice(0, 90)
  };
  if (song.id) rememberedMatch(song.id, match);
  return match;
}
var SPOTIFY_USER_AGENTS = ["Mozilla/5.0", "facebookexternalhit/1.1", "Twitterbot/1.0", BROWSER_UA];
async function fetchSpotifyHtml(url, hasData) {
  const notes = [];
  for (const agent of SPOTIFY_USER_AGENTS) {
    try {
      const html = await fetchText(url, { "user-agent": agent });
      if (hasData(html)) return html;
      notes.push(`${agent.slice(0, 12)}: page without song data (${Math.round(html.length / 1024)} KB)`);
    } catch (error) {
      notes.push(`${agent.slice(0, 12)}: ${describeError(error)}`);
    }
  }
  throw new Error(notes.join("; "));
}
function spotifySong(fields) {
  return {
    id: "",
    title: "",
    artist: "Unknown artist",
    album: "",
    year: "",
    duration: 0,
    videoId: "",
    coverUrl: "",
    lyrics: void 0,
    ...fields
  };
}
var cleanArtists = (text) => String(text || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
var firstCover = (value) => (JSON.stringify(value || {}).match(/https:\/\/i\.scdn\.co\/image\/[A-Za-z0-9]+/) || [""])[0];
async function readEmbed(type, id) {
  const html = await fetchSpotifyHtml(`https://open.spotify.com/embed/${type}/${id}`, (page) => page.includes('id="__NEXT_DATA__"'));
  const match = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  const entity = match ? JSON.parse(match[1])?.props?.pageProps?.state?.data?.entity : null;
  if (!entity) throw new Error("Spotify did not return the song data.");
  return entity;
}
async function readSpotifyTrackFromPage(id) {
  const html = await fetchSpotifyHtml(
    `https://open.spotify.com/track/${id}`,
    (page) => page.includes('property="og:title"') && page.includes('property="og:description"')
  );
  const doc = new DOMParser().parseFromString(html, "text/html");
  const og = (name) => doc.querySelector(`meta[property="${name}"]`)?.getAttribute("content") || "";
  const title = og("og:title");
  const description = og("og:description");
  if (!title || !description) throw new UserError("Spotify did not provide enough song information.");
  const parts = description.split("\xB7").map((part) => part.trim()).filter(Boolean);
  let year = "";
  for (const part of [...parts].reverse()) {
    const match = part.match(/\b(19|20)\d{2}\b/);
    if (match) {
      year = match[0];
      break;
    }
  }
  return spotifySong({
    id,
    title,
    artist: parts[0] || "Unknown artist",
    album: parts[1] || title,
    year,
    coverUrl: og("og:image")
  });
}
async function readSpotifyTrackFromEmbed(id) {
  const entity = await readEmbed("track", id);
  const title = entity.name || entity.title;
  if (!title) throw new UserError("Spotify did not provide enough song information.");
  const artists = Array.isArray(entity.artists) && entity.artists.length ? entity.artists.map((artist) => artist.name).filter(Boolean).join(", ") : cleanArtists(entity.subtitle);
  const release = typeof entity.releaseDate === "string" ? entity.releaseDate : entity.releaseDate?.isoString || "";
  return spotifySong({
    id,
    title,
    artist: artists || "Unknown artist",
    year: (release.match(/^\d{4}/) || [""])[0],
    duration: Math.round((Number(entity.duration) || 0) / 1e3),
    coverUrl: firstCover(entity)
  });
}
async function readSpotifyTrack(id) {
  try {
    return await readSpotifyTrackFromPage(id);
  } catch (pageError) {
    try {
      return await readSpotifyTrackFromEmbed(id);
    } catch {
    }
    try {
      const data = await fetchJsonDirect(
        "https://open.spotify.com/oembed?url=" + encodeURIComponent(`https://open.spotify.com/track/${id}`),
        6e3
      );
      if (data.title) {
        return spotifySong({ id, title: data.title, artist: "", titleOnly: true, coverUrl: data.thumbnail_url || "" });
      }
    } catch {
    }
    throw pageError;
  }
}
async function mapLimit(items, limit, task) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      try {
        results[index] = await task(items[index]);
      } catch {
        results[index] = null;
      }
    }
  });
  await Promise.all(workers);
  return results;
}
async function readSpotifyPlaylist(id) {
  const problems = [];
  if (!isNativeApp()) try {
    const entity = await readEmbed("playlist", id);
    const songs3 = (entity.trackList || []).filter((track) => /^spotify:track:/.test(track.uri || "") && track.title).slice(0, MAX_PLAYLIST_SONGS).map((track) => spotifySong({
      id: track.uri.split(":")[2],
      title: track.title,
      artist: cleanArtists(track.subtitle) || "Unknown artist",
      duration: Math.round((Number(track.duration) || 0) / 1e3)
    }));
    if (songs3.length) return { title: entity.name || entity.title || "Your playlist", songs: songs3 };
    problems.push("embed: no songs in the data");
  } catch (error) {
    problems.push(`embed: ${describeError(error)}`);
  }
  let html;
  try {
    html = await fetchSpotifyHtml(
      `https://open.spotify.com/playlist/${id}`,
      (page) => /spotify:track:|\/track\/[A-Za-z0-9]{22}/.test(page)
    );
  } catch (error) {
    problems.push(`page: ${describeError(error)}`);
    throw new UserError(
      "Could not read this playlist. Make sure it is public, or try a link to a single song. (" + problems.join(" | ").slice(0, 420) + ")"
    );
  }
  const doc = new DOMParser().parseFromString(html, "text/html");
  const title = doc.querySelector('meta[property="og:title"]')?.getAttribute("content") || "Your playlist";
  const ids = [...new Set([...html.matchAll(/(?:spotify:track:|\/track\/)([A-Za-z0-9]{22})/g)].map((m) => m[1]))].slice(0, MAX_PLAYLIST_SONGS);
  const songs2 = (await mapLimit(ids, 4, readSpotifyTrack)).filter(Boolean);
  if (!songs2.length) throw new UserError("Could not extract songs from this playlist.");
  return { title, songs: songs2 };
}
async function loadLink(rawUrl) {
  const link = parseLink(rawUrl);
  switch (link.kind) {
    case "youtube-video":
      return { isPlaylist: false, title: "", songs: [await getYouTubeVideo(link.id)] };
    case "youtube-playlist":
      return { isPlaylist: true, ...await getYouTubePlaylist(link.id) };
    case "spotify-track":
      return { isPlaylist: false, title: "", songs: [await readSpotifyTrack(link.id)] };
    default:
      return { isPlaylist: true, ...await readSpotifyPlaylist(link.id) };
  }
}
async function fetchLyrics(song) {
  if (!song.title || song.noMetadata) return null;
  const attempts = [
    { track_name: song.title, artist_name: song.artist },
    { track_name: song.title }
  ];
  for (const params of attempts) {
    const url = "https://lrclib.net/api/search?" + new URLSearchParams(params);
    let list;
    try {
      list = await fetchJsonDirect(url, 7e3);
    } catch {
      list = await fetchJson(url, { "user-agent": "SongDownloader/2.0" });
    }
    const entries = Array.isArray(list) ? list : [];
    let best = null;
    if (song.duration) {
      const close = entries.filter((e2) => e2.duration != null && Math.abs(e2.duration - song.duration) <= 2);
      best = close.length ? close.reduce((a2, b) => Math.abs(b.duration - song.duration) < Math.abs(a2.duration - song.duration) ? b : a2) : null;
    } else {
      best = entries.find((e2) => ratio(slugify(e2.trackName), slugify(song.title)) >= 85 && (!song.artist || ratio(slugify(e2.artistName), slugify(song.artist)) >= 60)) || null;
    }
    if (!best) continue;
    const text = best.syncedLyrics || best.plainLyrics || "";
    if (text) return text;
  }
  return null;
}
async function resolveSong(song, { lyrics }) {
  if (song.id && !song.coverUrl) {
    try {
      const details = await readSpotifyTrackFromPage(song.id);
      song.coverUrl = details.coverUrl;
      song.album = song.album || details.album;
      song.year = song.year || details.year;
    } catch {
    }
  }
  if (song.id && !song.duration) {
    try {
      song.duration = (await readSpotifyTrackFromEmbed(song.id)).duration;
    } catch {
    }
  }
  if (!song.videoId) {
    const match = await findOnYouTube(song);
    song.videoId = match.id;
    song.matchLabel = match.label || "";
    if (song.titleOnly && match.artist) {
      song.artist = match.artist;
      song.titleOnly = false;
    }
    song.duration = song.duration || match.duration;
  }
  if (!song.coverUrl) song.coverUrl = `https://i.ytimg.com/vi/${song.videoId}/hqdefault.jpg`;
  if (song.noMetadata) song.lyrics = null;
  if (lyrics && song.lyrics === void 0) {
    try {
      song.lyrics = await fetchLyrics(song);
    } catch {
      song.lyrics = null;
    }
  }
}

// ../../../tmp/build/node_modules/@ffmpeg/ffmpeg/dist/esm/const.js
var CORE_VERSION = "0.12.9";
var CORE_URL = `https://unpkg.com/@ffmpeg/core@${CORE_VERSION}/dist/umd/ffmpeg-core.js`;
var FFMessageType;
(function(FFMessageType2) {
  FFMessageType2["LOAD"] = "LOAD";
  FFMessageType2["EXEC"] = "EXEC";
  FFMessageType2["FFPROBE"] = "FFPROBE";
  FFMessageType2["WRITE_FILE"] = "WRITE_FILE";
  FFMessageType2["READ_FILE"] = "READ_FILE";
  FFMessageType2["DELETE_FILE"] = "DELETE_FILE";
  FFMessageType2["RENAME"] = "RENAME";
  FFMessageType2["CREATE_DIR"] = "CREATE_DIR";
  FFMessageType2["LIST_DIR"] = "LIST_DIR";
  FFMessageType2["DELETE_DIR"] = "DELETE_DIR";
  FFMessageType2["ERROR"] = "ERROR";
  FFMessageType2["DOWNLOAD"] = "DOWNLOAD";
  FFMessageType2["PROGRESS"] = "PROGRESS";
  FFMessageType2["LOG"] = "LOG";
  FFMessageType2["MOUNT"] = "MOUNT";
  FFMessageType2["UNMOUNT"] = "UNMOUNT";
})(FFMessageType || (FFMessageType = {}));

// ../../../tmp/build/node_modules/@ffmpeg/ffmpeg/dist/esm/utils.js
var getMessageID = /* @__PURE__ */ (() => {
  let messageID = 0;
  return () => messageID++;
})();

// ../../../tmp/build/node_modules/@ffmpeg/ffmpeg/dist/esm/errors.js
var ERROR_UNKNOWN_MESSAGE_TYPE = new Error("unknown message type");
var ERROR_NOT_LOADED = new Error("ffmpeg is not loaded, call `await ffmpeg.load()` first");
var ERROR_TERMINATED = new Error("called FFmpeg.terminate()");
var ERROR_IMPORT_FAILURE = new Error("failed to import ffmpeg-core.js");

// ../../../tmp/build/node_modules/@ffmpeg/ffmpeg/dist/esm/classes.js
var FFmpeg = class {
  #worker = null;
  /**
   * #resolves and #rejects tracks Promise resolves and rejects to
   * be called when we receive message from web worker.
   */
  #resolves = {};
  #rejects = {};
  #logEventCallbacks = [];
  #progressEventCallbacks = [];
  loaded = false;
  /**
   * register worker message event handlers.
   */
  #registerHandlers = () => {
    if (this.#worker) {
      this.#worker.onmessage = ({ data: { id, type, data } }) => {
        switch (type) {
          case FFMessageType.LOAD:
            this.loaded = true;
            this.#resolves[id](data);
            break;
          case FFMessageType.MOUNT:
          case FFMessageType.UNMOUNT:
          case FFMessageType.EXEC:
          case FFMessageType.FFPROBE:
          case FFMessageType.WRITE_FILE:
          case FFMessageType.READ_FILE:
          case FFMessageType.DELETE_FILE:
          case FFMessageType.RENAME:
          case FFMessageType.CREATE_DIR:
          case FFMessageType.LIST_DIR:
          case FFMessageType.DELETE_DIR:
            this.#resolves[id](data);
            break;
          case FFMessageType.LOG:
            this.#logEventCallbacks.forEach((f) => f(data));
            break;
          case FFMessageType.PROGRESS:
            this.#progressEventCallbacks.forEach((f) => f(data));
            break;
          case FFMessageType.ERROR:
            this.#rejects[id](data);
            break;
        }
        delete this.#resolves[id];
        delete this.#rejects[id];
      };
    }
  };
  /**
   * Generic function to send messages to web worker.
   */
  #send = ({ type, data }, trans = [], signal) => {
    if (!this.#worker) {
      return Promise.reject(ERROR_NOT_LOADED);
    }
    return new Promise((resolve, reject) => {
      const id = getMessageID();
      this.#worker && this.#worker.postMessage({ id, type, data }, trans);
      this.#resolves[id] = resolve;
      this.#rejects[id] = reject;
      signal?.addEventListener("abort", () => {
        reject(new DOMException(`Message # ${id} was aborted`, "AbortError"));
      }, { once: true });
    });
  };
  on(event, callback) {
    if (event === "log") {
      this.#logEventCallbacks.push(callback);
    } else if (event === "progress") {
      this.#progressEventCallbacks.push(callback);
    }
  }
  off(event, callback) {
    if (event === "log") {
      this.#logEventCallbacks = this.#logEventCallbacks.filter((f) => f !== callback);
    } else if (event === "progress") {
      this.#progressEventCallbacks = this.#progressEventCallbacks.filter((f) => f !== callback);
    }
  }
  /**
   * Loads ffmpeg-core inside web worker. It is required to call this method first
   * as it initializes WebAssembly and other essential variables.
   *
   * @category FFmpeg
   * @returns `true` if ffmpeg core is loaded for the first time.
   */
  load = ({ classWorkerURL, ...config } = {}, { signal } = {}) => {
    if (!this.#worker) {
      this.#worker = classWorkerURL ? new Worker(new URL(classWorkerURL, import.meta.url), {
        type: "module"
      }) : (
        // We need to duplicated the code here to enable webpack
        // to bundle worekr.js here.
        new Worker(new URL("./worker.js", import.meta.url), {
          type: "module"
        })
      );
      this.#registerHandlers();
    }
    return this.#send({
      type: FFMessageType.LOAD,
      data: config
    }, void 0, signal);
  };
  /**
   * Execute ffmpeg command.
   *
   * @remarks
   * To avoid common I/O issues, ["-nostdin", "-y"] are prepended to the args
   * by default.
   *
   * @example
   * ```ts
   * const ffmpeg = new FFmpeg();
   * await ffmpeg.load();
   * await ffmpeg.writeFile("video.avi", ...);
   * // ffmpeg -i video.avi video.mp4
   * await ffmpeg.exec(["-i", "video.avi", "video.mp4"]);
   * const data = ffmpeg.readFile("video.mp4");
   * ```
   *
   * @returns `0` if no error, `!= 0` if timeout (1) or error.
   * @category FFmpeg
   */
  exec = (args, timeout = -1, { signal } = {}) => this.#send({
    type: FFMessageType.EXEC,
    data: { args, timeout }
  }, void 0, signal);
  /**
   * Execute ffprobe command.
   *
   * @example
   * ```ts
   * const ffmpeg = new FFmpeg();
   * await ffmpeg.load();
   * await ffmpeg.writeFile("video.avi", ...);
   * // Getting duration of a video in seconds: ffprobe -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 video.avi -o output.txt
   * await ffmpeg.ffprobe(["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", "video.avi", "-o", "output.txt"]);
   * const data = ffmpeg.readFile("output.txt");
   * ```
   *
   * @returns `0` if no error, `!= 0` if timeout (1) or error.
   * @category FFmpeg
   */
  ffprobe = (args, timeout = -1, { signal } = {}) => this.#send({
    type: FFMessageType.FFPROBE,
    data: { args, timeout }
  }, void 0, signal);
  /**
   * Terminate all ongoing API calls and terminate web worker.
   * `FFmpeg.load()` must be called again before calling any other APIs.
   *
   * @category FFmpeg
   */
  terminate = () => {
    const ids = Object.keys(this.#rejects);
    for (const id of ids) {
      this.#rejects[id](ERROR_TERMINATED);
      delete this.#rejects[id];
      delete this.#resolves[id];
    }
    if (this.#worker) {
      this.#worker.terminate();
      this.#worker = null;
      this.loaded = false;
    }
  };
  /**
   * Write data to ffmpeg.wasm.
   *
   * @example
   * ```ts
   * const ffmpeg = new FFmpeg();
   * await ffmpeg.load();
   * await ffmpeg.writeFile("video.avi", await fetchFile("../video.avi"));
   * await ffmpeg.writeFile("text.txt", "hello world");
   * ```
   *
   * @category File System
   */
  writeFile = (path, data, { signal } = {}) => {
    const trans = [];
    if (data instanceof Uint8Array) {
      trans.push(data.buffer);
    }
    return this.#send({
      type: FFMessageType.WRITE_FILE,
      data: { path, data }
    }, trans, signal);
  };
  mount = (fsType, options, mountPoint) => {
    const trans = [];
    return this.#send({
      type: FFMessageType.MOUNT,
      data: { fsType, options, mountPoint }
    }, trans);
  };
  unmount = (mountPoint) => {
    const trans = [];
    return this.#send({
      type: FFMessageType.UNMOUNT,
      data: { mountPoint }
    }, trans);
  };
  /**
   * Read data from ffmpeg.wasm.
   *
   * @example
   * ```ts
   * const ffmpeg = new FFmpeg();
   * await ffmpeg.load();
   * const data = await ffmpeg.readFile("video.mp4");
   * ```
   *
   * @category File System
   */
  readFile = (path, encoding = "binary", { signal } = {}) => this.#send({
    type: FFMessageType.READ_FILE,
    data: { path, encoding }
  }, void 0, signal);
  /**
   * Delete a file.
   *
   * @category File System
   */
  deleteFile = (path, { signal } = {}) => this.#send({
    type: FFMessageType.DELETE_FILE,
    data: { path }
  }, void 0, signal);
  /**
   * Rename a file or directory.
   *
   * @category File System
   */
  rename = (oldPath, newPath, { signal } = {}) => this.#send({
    type: FFMessageType.RENAME,
    data: { oldPath, newPath }
  }, void 0, signal);
  /**
   * Create a directory.
   *
   * @category File System
   */
  createDir = (path, { signal } = {}) => this.#send({
    type: FFMessageType.CREATE_DIR,
    data: { path }
  }, void 0, signal);
  /**
   * List directory contents.
   *
   * @category File System
   */
  listDir = (path, { signal } = {}) => this.#send({
    type: FFMessageType.LIST_DIR,
    data: { path }
  }, void 0, signal);
  /**
   * Delete an empty directory.
   *
   * @category File System
   */
  deleteDir = (path, { signal } = {}) => this.#send({
    type: FFMessageType.DELETE_DIR,
    data: { path }
  }, void 0, signal);
};

// ../../../tmp/build/node_modules/@ffmpeg/ffmpeg/dist/esm/types.js
var FFFSType;
(function(FFFSType2) {
  FFFSType2["MEMFS"] = "MEMFS";
  FFFSType2["NODEFS"] = "NODEFS";
  FFFSType2["NODERAWFS"] = "NODERAWFS";
  FFFSType2["IDBFS"] = "IDBFS";
  FFFSType2["WORKERFS"] = "WORKERFS";
  FFFSType2["PROXYFS"] = "PROXYFS";
})(FFFSType || (FFFSType = {}));

// ../../../tmp/build/node_modules/browser-id3-writer/dist/browser-id3-writer.mjs
function e(e2) {
  return String(e2).split("").map((e3) => e3.charCodeAt(0));
}
function t(t2) {
  return new Uint8Array(e(t2));
}
function a(t2) {
  const a2 = new ArrayBuffer(2 * t2.length), r2 = new Uint8Array(a2);
  return new Uint16Array(a2).set(e(t2)), r2;
}
function r(e2) {
  const t2 = 255;
  return [e2 >>> 24 & t2, e2 >>> 16 & t2, e2 >>> 8 & t2, e2 & t2];
}
function n(e2) {
  return 11 + e2;
}
function s(e2, t2, a2, r2) {
  return 11 + t2 + 1 + 1 + (r2 ? 2 + 2 * (a2 + 1) : a2 + 1) + e2;
}
function i(e2) {
  let t2 = 0;
  return e2.forEach((e3) => {
    t2 += 2 + 2 * e3[0].length + 2 + 2 + 2 * e3[1].length + 2;
  }), 11 + t2;
}
function c(e2, t2) {
  const a2 = 2 * t2;
  let r2 = 0;
  return e2.forEach((e3) => {
    r2 += 2 + 2 * e3[0].length + 2 + 4;
  }), 18 + a2 + 2 + r2;
}
var o = class {
  _setIntegerFrame(e2, t2) {
    const a2 = parseInt(t2, 10);
    this.frames.push({ name: e2, value: a2, size: n(a2.toString().length) });
  }
  _setStringFrame(e2, t2) {
    const a2 = t2.toString();
    let r2 = 13 + 2 * a2.length;
    "TDAT" === e2 && (r2 = n(a2.length)), this.frames.push({ name: e2, value: a2, size: r2 });
  }
  _setPictureFrame(e2, t2, a2, r2) {
    const n2 = (function(e3) {
      if (!e3 || !e3.length) return null;
      if (255 === e3[0] && 216 === e3[1] && 255 === e3[2]) return "image/jpeg";
      if (137 === e3[0] && 80 === e3[1] && 78 === e3[2] && 71 === e3[3]) return "image/png";
      if (71 === e3[0] && 73 === e3[1] && 70 === e3[2]) return "image/gif";
      if (87 === e3[8] && 69 === e3[9] && 66 === e3[10] && 80 === e3[11]) return "image/webp";
      const t3 = 73 === e3[0] && 73 === e3[1] && 42 === e3[2] && 0 === e3[3], a3 = 77 === e3[0] && 77 === e3[1] && 0 === e3[2] && 42 === e3[3];
      return t3 || a3 ? "image/tiff" : 66 === e3[0] && 77 === e3[1] ? "image/bmp" : 0 === e3[0] && 0 === e3[1] && 1 === e3[2] && 0 === e3[3] ? "image/x-icon" : null;
    })(new Uint8Array(t2)), i2 = a2.toString();
    if (!n2) throw new Error("Unknown picture MIME type");
    a2 || (r2 = false), this.frames.push({ name: "APIC", value: t2, pictureType: e2, mimeType: n2, useUnicodeEncoding: r2, description: i2, size: s(t2.byteLength, n2.length, i2.length, r2) });
  }
  _setLyricsFrame(e2, t2, a2) {
    const r2 = e2.split("").map((e3) => e3.charCodeAt(0)), n2 = t2.toString(), s2 = a2.toString();
    var i2, c2;
    this.frames.push({ name: "USLT", value: s2, language: r2, description: n2, size: (i2 = n2.length, c2 = s2.length, 16 + 2 * i2 + 2 + 2 + 2 * c2) });
  }
  _setCommentFrame(e2, t2, a2) {
    const r2 = e2.split("").map((e3) => e3.charCodeAt(0)), n2 = t2.toString(), s2 = a2.toString();
    var i2, c2;
    this.frames.push({ name: "COMM", value: s2, language: r2, description: n2, size: (i2 = n2.length, c2 = s2.length, 16 + 2 * i2 + 2 + 2 + 2 * c2) });
  }
  _setPrivateFrame(e2, t2) {
    const a2 = e2.toString();
    var r2, n2;
    this.frames.push({ name: "PRIV", value: t2, id: a2, size: (r2 = a2.length, n2 = t2.byteLength, 10 + r2 + 1 + n2) });
  }
  _setUserStringFrame(e2, t2) {
    const a2 = e2.toString(), r2 = t2.toString();
    var n2, s2;
    this.frames.push({ name: "TXXX", description: a2, value: r2, size: (n2 = a2.length, s2 = r2.length, 13 + 2 * n2 + 2 + 2 + 2 * s2) });
  }
  _setUrlLinkFrame(e2, t2) {
    const a2 = t2.toString();
    var r2;
    this.frames.push({ name: e2, value: a2, size: (r2 = a2.length, 10 + r2) });
  }
  _setPairedTextFrame(e2, t2) {
    this.frames.push({ name: e2, value: t2, size: i(t2) });
  }
  _setSynchronisedLyricsFrame(e2, t2, a2, r2, n2) {
    const s2 = n2.toString(), i2 = r2.split("").map((e3) => e3.charCodeAt(0));
    this.frames.push({ name: "SYLT", value: t2, language: i2, description: s2, type: e2, timestampFormat: a2, size: c(t2, s2.length) });
  }
  constructor(e2) {
    if (!e2 || "object" != typeof e2 || !("byteLength" in e2)) throw new Error("First argument should be an instance of ArrayBuffer or Buffer");
    this.arrayBuffer = e2, this.padding = 4096, this.frames = [], this.url = "";
  }
  setFrame(e2, t2) {
    switch (e2) {
      case "TPE1":
      case "TCOM":
      case "TCON": {
        if (!Array.isArray(t2)) throw new Error(`${e2} frame value should be an array of strings`);
        const a2 = "TCON" === e2 ? ";" : "/", r2 = t2.join(a2);
        this._setStringFrame(e2, r2);
        break;
      }
      case "TLAN":
      case "TIT1":
      case "TIT2":
      case "TIT3":
      case "TALB":
      case "TPE2":
      case "TPE3":
      case "TPE4":
      case "TRCK":
      case "TPOS":
      case "TMED":
      case "TPUB":
      case "TCOP":
      case "TKEY":
      case "TEXT":
      case "TDAT":
      case "TCMP":
      case "TSSE":
      case "TSRC":
        this._setStringFrame(e2, t2);
        break;
      case "TBPM":
      case "TLEN":
      case "TYER":
        this._setIntegerFrame(e2, t2);
        break;
      case "USLT":
        if (t2.language = t2.language || "eng", "object" != typeof t2 || !("description" in t2) || !("lyrics" in t2)) throw new Error("USLT frame value should be an object with keys description and lyrics");
        if (t2.language && !t2.language.match(/[a-z]{3}/i)) throw new Error("Language must be coded following the ISO 639-2 standards");
        this._setLyricsFrame(t2.language, t2.description, t2.lyrics);
        break;
      case "APIC":
        if ("object" != typeof t2 || !("type" in t2) || !("data" in t2) || !("description" in t2)) throw new Error("APIC frame value should be an object with keys type, data and description");
        if (t2.type < 0 || t2.type > 20) throw new Error("Incorrect APIC frame picture type");
        this._setPictureFrame(t2.type, t2.data, t2.description, !!t2.useUnicodeEncoding);
        break;
      case "TXXX":
        if ("object" != typeof t2 || !("description" in t2) || !("value" in t2)) throw new Error("TXXX frame value should be an object with keys description and value");
        this._setUserStringFrame(t2.description, t2.value);
        break;
      case "WCOM":
      case "WCOP":
      case "WOAF":
      case "WOAR":
      case "WOAS":
      case "WORS":
      case "WPAY":
      case "WPUB":
        this._setUrlLinkFrame(e2, t2);
        break;
      case "COMM":
        if (t2.language = t2.language || "eng", "object" != typeof t2 || !("description" in t2) || !("text" in t2)) throw new Error("COMM frame value should be an object with keys description and text");
        if (t2.language && !t2.language.match(/[a-z]{3}/i)) throw new Error("Language must be coded following the ISO 639-2 standards");
        this._setCommentFrame(t2.language, t2.description, t2.text);
        break;
      case "PRIV":
        if ("object" != typeof t2 || !("id" in t2) || !("data" in t2)) throw new Error("PRIV frame value should be an object with keys id and data");
        this._setPrivateFrame(t2.id, t2.data);
        break;
      case "IPLS":
        if (!Array.isArray(t2) || !Array.isArray(t2[0])) throw new Error("IPLS frame value should be an array of pairs");
        this._setPairedTextFrame(e2, t2);
        break;
      case "SYLT":
        if ("object" != typeof t2 || !("type" in t2) || !("text" in t2) || !("timestampFormat" in t2)) throw new Error("SYLT frame value should be an object with keys type, text and timestampFormat");
        if (!Array.isArray(t2.text) || !Array.isArray(t2.text[0])) throw new Error("SYLT frame text value should be an array of pairs");
        if (t2.type < 0 || t2.type > 6) throw new Error("Incorrect SYLT frame content type");
        if (t2.timestampFormat < 1 || t2.timestampFormat > 2) throw new Error("Incorrect SYLT frame time stamp format");
        t2.language = t2.language || "eng", t2.description = t2.description || "", this._setSynchronisedLyricsFrame(t2.type, t2.text, t2.timestampFormat, t2.language, t2.description);
        break;
      default:
        throw new Error(`Unsupported frame ${e2}`);
    }
    return this;
  }
  removeTag() {
    if (this.arrayBuffer.byteLength < 10) return;
    const e2 = new Uint8Array(this.arrayBuffer), t2 = e2[3], a2 = ((r2 = [e2[6], e2[7], e2[8], e2[9]])[0] << 21) + (r2[1] << 14) + (r2[2] << 7) + r2[3] + 10;
    var r2, n2;
    73 !== (n2 = e2)[0] || 68 !== n2[1] || 51 !== n2[2] || t2 < 2 || t2 > 4 || (this.arrayBuffer = new Uint8Array(e2.subarray(a2)).buffer);
  }
  addTag() {
    this.removeTag();
    const e2 = [255, 254], n2 = 10 + this.frames.reduce((e3, t2) => e3 + t2.size, 0) + this.padding, s2 = new ArrayBuffer(this.arrayBuffer.byteLength + n2), i2 = new Uint8Array(s2);
    let c2 = 0, o2 = [];
    return o2 = [73, 68, 51, 3], i2.set(o2, c2), c2 += o2.length, c2++, c2++, o2 = (function(e3) {
      const t2 = 127;
      return [e3 >>> 21 & t2, e3 >>> 14 & t2, e3 >>> 7 & t2, e3 & t2];
    })(n2 - 10), i2.set(o2, c2), c2 += o2.length, this.frames.forEach((n3) => {
      switch (o2 = t(n3.name), i2.set(o2, c2), c2 += o2.length, o2 = r(n3.size - 10), i2.set(o2, c2), c2 += o2.length, c2 += 2, n3.name) {
        case "WCOM":
        case "WCOP":
        case "WOAF":
        case "WOAR":
        case "WOAS":
        case "WORS":
        case "WPAY":
        case "WPUB":
          o2 = t(n3.value), i2.set(o2, c2), c2 += o2.length;
          break;
        case "TPE1":
        case "TCOM":
        case "TCON":
        case "TLAN":
        case "TIT1":
        case "TIT2":
        case "TIT3":
        case "TALB":
        case "TPE2":
        case "TPE3":
        case "TPE4":
        case "TRCK":
        case "TPOS":
        case "TKEY":
        case "TMED":
        case "TPUB":
        case "TCOP":
        case "TEXT":
        case "TSSE":
        case "TSRC":
          o2 = [1].concat(e2), i2.set(o2, c2), c2 += o2.length, o2 = a(n3.value), i2.set(o2, c2), c2 += o2.length;
          break;
        case "TXXX":
        case "USLT":
        case "COMM":
          o2 = [1], "USLT" !== n3.name && "COMM" !== n3.name || (o2 = o2.concat(n3.language)), o2 = o2.concat(e2), i2.set(o2, c2), c2 += o2.length, o2 = a(n3.description), i2.set(o2, c2), c2 += o2.length, o2 = [0, 0].concat(e2), i2.set(o2, c2), c2 += o2.length, o2 = a(n3.value), i2.set(o2, c2), c2 += o2.length;
          break;
        case "TBPM":
        case "TLEN":
        case "TDAT":
        case "TYER":
          c2++, o2 = t(n3.value), i2.set(o2, c2), c2 += o2.length;
          break;
        case "PRIV":
          o2 = t(n3.id), i2.set(o2, c2), c2 += o2.length, c2++, i2.set(new Uint8Array(n3.value), c2), c2 += n3.value.byteLength;
          break;
        case "APIC":
          o2 = [n3.useUnicodeEncoding ? 1 : 0], i2.set(o2, c2), c2 += o2.length, o2 = t(n3.mimeType), i2.set(o2, c2), c2 += o2.length, o2 = [0, n3.pictureType], i2.set(o2, c2), c2 += o2.length, n3.useUnicodeEncoding ? (o2 = [].concat(e2), i2.set(o2, c2), c2 += o2.length, o2 = a(n3.description), i2.set(o2, c2), c2 += o2.length, c2 += 2) : (o2 = t(n3.description), i2.set(o2, c2), c2 += o2.length, c2++), i2.set(new Uint8Array(n3.value), c2), c2 += n3.value.byteLength;
          break;
        case "IPLS":
          o2 = [1], i2.set(o2, c2), c2 += o2.length, n3.value.forEach((t2) => {
            o2 = [].concat(e2), i2.set(o2, c2), c2 += o2.length, o2 = a(t2[0].toString()), i2.set(o2, c2), c2 += o2.length, o2 = [0, 0].concat(e2), i2.set(o2, c2), c2 += o2.length, o2 = a(t2[1].toString()), i2.set(o2, c2), c2 += o2.length, o2 = [0, 0], i2.set(o2, c2), c2 += o2.length;
          });
          break;
        case "SYLT":
          o2 = [1].concat(n3.language).concat(n3.timestampFormat).concat(n3.type), i2.set(o2, c2), c2 += o2.length, o2 = [].concat(e2), i2.set(o2, c2), c2 += o2.length, o2 = a(n3.description), i2.set(o2, c2), c2 += o2.length, c2 += 2, n3.value.forEach((t2) => {
            o2 = [].concat(e2), i2.set(o2, c2), c2 += o2.length, o2 = a(t2[0].toString()), i2.set(o2, c2), c2 += o2.length, o2 = [0, 0], i2.set(o2, c2), c2 += o2.length, o2 = r(t2[1]), i2.set(o2, c2), c2 += o2.length;
          });
      }
    }), c2 += this.padding, i2.set(new Uint8Array(this.arrayBuffer), c2), this.arrayBuffer = s2, s2;
  }
  getBlob() {
    return new Blob([this.arrayBuffer], { type: "audio/mpeg" });
  }
  getURL() {
    return this.url || (this.url = URL.createObjectURL(this.getBlob())), this.url;
  }
  revokeURL() {
    URL.revokeObjectURL(this.url);
  }
};

// src/ffmpeg-worker.txt
var ffmpeg_worker_default = '// ../../../tmp/build/node_modules/@ffmpeg/ffmpeg/dist/esm/const.js\nvar CORE_VERSION = "0.12.9";\nvar CORE_URL = `https://unpkg.com/@ffmpeg/core@${CORE_VERSION}/dist/umd/ffmpeg-core.js`;\nvar FFMessageType;\n(function(FFMessageType2) {\n  FFMessageType2["LOAD"] = "LOAD";\n  FFMessageType2["EXEC"] = "EXEC";\n  FFMessageType2["FFPROBE"] = "FFPROBE";\n  FFMessageType2["WRITE_FILE"] = "WRITE_FILE";\n  FFMessageType2["READ_FILE"] = "READ_FILE";\n  FFMessageType2["DELETE_FILE"] = "DELETE_FILE";\n  FFMessageType2["RENAME"] = "RENAME";\n  FFMessageType2["CREATE_DIR"] = "CREATE_DIR";\n  FFMessageType2["LIST_DIR"] = "LIST_DIR";\n  FFMessageType2["DELETE_DIR"] = "DELETE_DIR";\n  FFMessageType2["ERROR"] = "ERROR";\n  FFMessageType2["DOWNLOAD"] = "DOWNLOAD";\n  FFMessageType2["PROGRESS"] = "PROGRESS";\n  FFMessageType2["LOG"] = "LOG";\n  FFMessageType2["MOUNT"] = "MOUNT";\n  FFMessageType2["UNMOUNT"] = "UNMOUNT";\n})(FFMessageType || (FFMessageType = {}));\n\n// ../../../tmp/build/node_modules/@ffmpeg/ffmpeg/dist/esm/errors.js\nvar ERROR_UNKNOWN_MESSAGE_TYPE = new Error("unknown message type");\nvar ERROR_NOT_LOADED = new Error("ffmpeg is not loaded, call `await ffmpeg.load()` first");\nvar ERROR_TERMINATED = new Error("called FFmpeg.terminate()");\nvar ERROR_IMPORT_FAILURE = new Error("failed to import ffmpeg-core.js");\n\n// ../../../tmp/build/node_modules/@ffmpeg/ffmpeg/dist/esm/worker.js\nvar ffmpeg;\nvar load = async ({ coreURL: _coreURL, wasmURL: _wasmURL, workerURL: _workerURL }) => {\n  const first = !ffmpeg;\n  try {\n    if (!_coreURL)\n      _coreURL = CORE_URL;\n    importScripts(_coreURL);\n  } catch {\n    if (!_coreURL || _coreURL === CORE_URL)\n      _coreURL = CORE_URL.replace("/umd/", "/esm/");\n    self.createFFmpegCore = (await import(\n      /* @vite-ignore */\n      _coreURL\n    )).default;\n    if (!self.createFFmpegCore) {\n      throw ERROR_IMPORT_FAILURE;\n    }\n  }\n  const coreURL = _coreURL;\n  const wasmURL = _wasmURL ? _wasmURL : _coreURL.replace(/.js$/g, ".wasm");\n  const workerURL = _workerURL ? _workerURL : _coreURL.replace(/.js$/g, ".worker.js");\n  ffmpeg = await self.createFFmpegCore({\n    // Fix `Overload resolution failed.` when using multi-threaded ffmpeg-core.\n    // Encoded wasmURL and workerURL in the URL as a hack to fix locateFile issue.\n    mainScriptUrlOrBlob: `${coreURL}#${btoa(JSON.stringify({ wasmURL, workerURL }))}`\n  });\n  ffmpeg.setLogger((data) => self.postMessage({ type: FFMessageType.LOG, data }));\n  ffmpeg.setProgress((data) => self.postMessage({\n    type: FFMessageType.PROGRESS,\n    data\n  }));\n  return first;\n};\nvar exec = ({ args, timeout = -1 }) => {\n  ffmpeg.setTimeout(timeout);\n  ffmpeg.exec(...args);\n  const ret = ffmpeg.ret;\n  ffmpeg.reset();\n  return ret;\n};\nvar ffprobe = ({ args, timeout = -1 }) => {\n  ffmpeg.setTimeout(timeout);\n  ffmpeg.ffprobe(...args);\n  const ret = ffmpeg.ret;\n  ffmpeg.reset();\n  return ret;\n};\nvar writeFile = ({ path, data }) => {\n  ffmpeg.FS.writeFile(path, data);\n  return true;\n};\nvar readFile = ({ path, encoding }) => ffmpeg.FS.readFile(path, { encoding });\nvar deleteFile = ({ path }) => {\n  ffmpeg.FS.unlink(path);\n  return true;\n};\nvar rename = ({ oldPath, newPath }) => {\n  ffmpeg.FS.rename(oldPath, newPath);\n  return true;\n};\nvar createDir = ({ path }) => {\n  ffmpeg.FS.mkdir(path);\n  return true;\n};\nvar listDir = ({ path }) => {\n  const names = ffmpeg.FS.readdir(path);\n  const nodes = [];\n  for (const name of names) {\n    const stat = ffmpeg.FS.stat(`${path}/${name}`);\n    const isDir = ffmpeg.FS.isDir(stat.mode);\n    nodes.push({ name, isDir });\n  }\n  return nodes;\n};\nvar deleteDir = ({ path }) => {\n  ffmpeg.FS.rmdir(path);\n  return true;\n};\nvar mount = ({ fsType, options, mountPoint }) => {\n  const str = fsType;\n  const fs = ffmpeg.FS.filesystems[str];\n  if (!fs)\n    return false;\n  ffmpeg.FS.mount(fs, options, mountPoint);\n  return true;\n};\nvar unmount = ({ mountPoint }) => {\n  ffmpeg.FS.unmount(mountPoint);\n  return true;\n};\nself.onmessage = async ({ data: { id, type, data: _data } }) => {\n  const trans = [];\n  let data;\n  try {\n    if (type !== FFMessageType.LOAD && !ffmpeg)\n      throw ERROR_NOT_LOADED;\n    switch (type) {\n      case FFMessageType.LOAD:\n        data = await load(_data);\n        break;\n      case FFMessageType.EXEC:\n        data = exec(_data);\n        break;\n      case FFMessageType.FFPROBE:\n        data = ffprobe(_data);\n        break;\n      case FFMessageType.WRITE_FILE:\n        data = writeFile(_data);\n        break;\n      case FFMessageType.READ_FILE:\n        data = readFile(_data);\n        break;\n      case FFMessageType.DELETE_FILE:\n        data = deleteFile(_data);\n        break;\n      case FFMessageType.RENAME:\n        data = rename(_data);\n        break;\n      case FFMessageType.CREATE_DIR:\n        data = createDir(_data);\n        break;\n      case FFMessageType.LIST_DIR:\n        data = listDir(_data);\n        break;\n      case FFMessageType.DELETE_DIR:\n        data = deleteDir(_data);\n        break;\n      case FFMessageType.MOUNT:\n        data = mount(_data);\n        break;\n      case FFMessageType.UNMOUNT:\n        data = unmount(_data);\n        break;\n      default:\n        throw ERROR_UNKNOWN_MESSAGE_TYPE;\n    }\n  } catch (e) {\n    self.postMessage({\n      id,\n      type: FFMessageType.ERROR,\n      data: e.toString()\n    });\n    return;\n  }\n  if (data instanceof Uint8Array) {\n    trans.push(data.buffer);\n  }\n  self.postMessage({ id, type, data }, trans);\n};\n';

// src/audio.js
var CDN = "https://cdn.jsdelivr.net/npm";
var CDN_BACKUP = "https://unpkg.com";
var CORE_JS_PATH = "@ffmpeg/core@0.12.10/dist/esm/ffmpeg-core.js";
var CORE_WASM_PATH = "@ffmpeg/core@0.12.10/dist/esm/ffmpeg-core.wasm";
var CLIENTS = ["ANDROID_VR", "IOS", "ANDROID", "MWEB", "TV_EMBEDDED", "WEB_EMBEDDED", "WEB_CREATOR", "TV"];
var DIRECT_LINK_CLIENTS = /* @__PURE__ */ new Set(["ANDROID_VR", "IOS", "ANDROID"]);
var CHUNK_SIZE = 2 * 1024 * 1024;
async function fetchInChunks(url, totalBytes, onFraction) {
  const parts = [];
  let received = 0;
  while (!totalBytes || received < totalBytes) {
    let chunk = null;
    let lastError = null;
    for (let attempt = 0; attempt < 3 && !chunk; attempt++) {
      try {
        const response = await proxiedFetch(`${url}&range=${received}-${received + CHUNK_SIZE - 1}`);
        if (!response.ok) throw new Error(`YouTube refused the download (HTTP ${response.status})`);
        chunk = new Uint8Array(await response.arrayBuffer());
      } catch (error) {
        lastError = error;
        await wait(600 * (attempt + 1));
      }
    }
    if (!chunk) throw lastError;
    if (!chunk.length) break;
    parts.push(chunk);
    received += chunk.length;
    onFraction(totalBytes ? Math.min(received / totalBytes, 1) : 0);
    if (!totalBytes && chunk.length < CHUNK_SIZE) break;
  }
  const audio = new Uint8Array(received);
  let offset = 0;
  for (const part of parts) {
    audio.set(part, offset);
    offset += part.length;
  }
  return audio;
}
function whyNoAudio(info) {
  const status = info.playability_status;
  const reason = status?.reason ? ` (${String(status.reason).replace(/\s+/g, " ").slice(0, 70)})` : "";
  return `${status?.status || "no data"}${reason}`;
}
async function audioLink(yt, videoId, client) {
  const info = await yt.getBasicInfo(videoId, { client });
  if (!info.streaming_data) throw new Error(whyNoAudio(info));
  const format = info.chooseFormat({ type: "audio", quality: "best" });
  if (format.url && (DIRECT_LINK_CLIENTS.has(client) || !/[?&]n=/.test(format.url))) return format;
  const player = (await getYouTubeWithPlayer()).session.player;
  return { url: await format.decipher(player), content_length: format.content_length };
}
async function downloadFromPiped(videoId, onFraction) {
  const data = await pipedStreams(videoId);
  const streams = (data.audioStreams || []).filter((stream) => stream.url && !stream.videoOnly);
  if (!streams.length) throw new Error("no audio links");
  const isMp4 = (stream) => /mp4/i.test(stream.mimeType || "") ? 1 : 0;
  const best = [...streams].sort((x, y) => isMp4(y) - isMp4(x) || (y.bitrate || 0) - (x.bitrate || 0))[0];
  return fetchBytesDirect(best.url, onFraction, { sizeHint: Number(best.contentLength) || 0 });
}
var ATTEMPTS = ["ANDROID_VR", "Piped", ...CLIENTS.slice(1)];
async function downloadAudio(videoId, onFraction) {
  const reasons = /* @__PURE__ */ new Map();
  let session = null;
  for (const attempt of ATTEMPTS) {
    try {
      if (attempt === "Piped") return await downloadFromPiped(videoId, onFraction);
      session = session || await getYouTube();
      const format = await audioLink(session, videoId, attempt);
      if (!format?.url) throw new Error("no link");
      return await fetchInChunks(format.url, Number(format.content_length) || 0, onFraction);
    } catch (error) {
      const reason = String(error?.message || error).replace(/https?:\/\/\S+/g, "...").slice(0, 120);
      reasons.set(reason, [...reasons.get(reason) || [], attempt]);
    }
  }
  const summary = [...reasons].map(([reason, names]) => `${names.join(", ")}: ${reason}`).join(" | ");
  throw new Error("YouTube would not give us this audio. " + summary);
}
var ffmpegPromise = null;
async function toBlobURL(path, type) {
  let lastError = null;
  for (const base of [CDN, CDN_BACKUP]) {
    try {
      const response = await fetch(`${base}/${path}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return URL.createObjectURL(new Blob([await response.blob()], { type }));
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`Could not download the converter (${lastError?.message || "network error"}).`);
}
function getFFmpeg() {
  if (!ffmpegPromise) {
    ffmpegPromise = (async () => {
      const ffmpeg = new FFmpeg();
      const workerURL = URL.createObjectURL(new Blob([ffmpeg_worker_default], { type: "text/javascript" }));
      await ffmpeg.load({
        classWorkerURL: workerURL,
        coreURL: await toBlobURL(CORE_JS_PATH, "text/javascript"),
        wasmURL: await toBlobURL(CORE_WASM_PATH, "application/wasm")
      });
      return ffmpeg;
    })().catch((error) => {
      ffmpegPromise = null;
      throw error;
    });
  }
  return ffmpegPromise;
}
var conversionQueue = Promise.resolve();
function convertToMp3(audio, quality, onStatus) {
  const job = conversionQueue.then(async () => {
    onStatus("Loading converter (first time only, about 30 MB)", null);
    const ffmpeg = await getFFmpeg();
    const onProgress = ({ progress }) => onStatus("Converting to MP3", Math.max(0, Math.min(progress, 1)));
    ffmpeg.on("progress", onProgress);
    try {
      onStatus("Converting to MP3", 0);
      await ffmpeg.writeFile("input.audio", audio);
      const code = await ffmpeg.exec([
        "-i",
        "input.audio",
        "-vn",
        "-map_metadata",
        "-1",
        "-c:a",
        "libmp3lame",
        "-b:a",
        `${quality}k`,
        "output.mp3"
      ]);
      if (code !== 0) throw new Error("The converter failed on this audio.");
      return await ffmpeg.readFile("output.mp3");
    } finally {
      ffmpeg.off("progress", onProgress);
      for (const name of ["input.audio", "output.mp3"]) {
        try {
          await ffmpeg.deleteFile(name);
        } catch {
        }
      }
    }
  });
  conversionQueue = job.catch(() => {
  });
  return job;
}
async function fetchCoverJpeg(url) {
  try {
    let blob = null;
    try {
      blob = await fetchBlobDirect(url);
    } catch {
    }
    if (!blob) {
      const response = await proxiedFetch(url);
      if (!response.ok) return null;
      blob = await response.blob();
    }
    const bitmap = await createImageBitmap(blob);
    const side = Math.min(bitmap.width, bitmap.height);
    const size = Math.min(side, 800);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    canvas.getContext("2d").drawImage(
      bitmap,
      (bitmap.width - side) / 2,
      (bitmap.height - side) / 2,
      side,
      side,
      0,
      0,
      size,
      size
    );
    const jpeg = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
    return jpeg ? await jpeg.arrayBuffer() : null;
  } catch {
    return null;
  }
}
async function writeTags(mp3, song, options, cover, lyrics) {
  const buffer = mp3.buffer.slice(mp3.byteOffset, mp3.byteOffset + mp3.byteLength);
  const writer = new o(buffer);
  if (options.metadata && !song.noMetadata) {
    writer.setFrame("TIT2", song.title || "Unknown title");
    writer.setFrame("TPE1", [song.artist || "Unknown artist"]);
    writer.setFrame("TALB", song.album || song.title || "Unknown album");
    if (/^\d{4}$/.test(song.year || "")) writer.setFrame("TYER", Number(song.year));
    if (cover) writer.setFrame("APIC", { type: 3, data: cover, description: "Album cover" });
  }
  if (lyrics) writer.setFrame("USLT", { description: "", lyrics, language: "eng" });
  writer.addTag();
  return writer.getBlob();
}
function safeFileName(song) {
  if (song.noMetadata) return `youtube-${song.videoId}.mp3`;
  const name = String(song.title || "song").replace(/[<>:"/\\|?*\x00-\x1f]/g, "").replace(/\s+/g, " ").trim().replace(/^\.+|\.+$/g, "");
  return (name.slice(0, 150) || "song") + ".mp3";
}
async function buildMp3(song, options, onStage) {
  onStage("Downloading audio", 0);
  const raw = await downloadAudio(song.videoId, (f) => onStage("Downloading audio", f * 0.5));
  const mp3 = await convertToMp3(raw, options.quality, (message, f) => onStage(message, f == null ? null : 0.5 + f * 0.4));
  onStage("Adding song information", 0.92);
  const cover = options.metadata && song.coverUrl ? await fetchCoverJpeg(song.coverUrl) : null;
  let lyrics = null;
  if (options.lyrics) {
    try {
      lyrics = song.lyrics !== void 0 ? song.lyrics : await fetchLyrics(song);
    } catch {
      lyrics = null;
    }
  }
  const blob = await writeTags(mp3, song, options, cover, lyrics);
  return { blob, filename: safeFileName(song) };
}

// src/app.js
window.__appReady = true;
var $ = (id) => document.getElementById(id);
$("status").textContent = "";
var isShortList = (list) => list.length <= 5;
var PLACEHOLDER = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 48 48'%3E%3Ctext x='24' y='33' text-anchor='middle' font-size='26' fill='%23888'%3E%E2%99%AA%3C/text%3E%3C/svg%3E";
if (isNativeApp()) {
  const line = $("helper");
  lin
