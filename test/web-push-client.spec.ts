import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createPushClient } from "../src/components/delivery/web-push";

// A synthetic browser and same-origin API. No permission prompts or push providers.
function device() {
  const calls: string[] = [];
  const record = { endpoint:"https://example.invalid/this-device", keys:{ auth:"fixture", p256dh:"fixture" } };
  const state = { installed:false, linked:false, mine:false, available:true, standalone:false, permission:"granted" };
  const sub = {
    toJSON: () => record,
    unsubscribe: async () => { calls.push("detach"); state.linked = false; return true; },
  };
  const reg = {
    scope:"https://example.invalid/footlink-push/", active:{state:"activated"},
    pushManager:{
      getSubscription: async () => state.linked ? sub : null,
      subscribe: async (options: PushSubscriptionOptions) => {
        expect(options.userVisibleOnly).toBe(true);
        expect(options.applicationServerKey?.byteLength).toBe(65);
        calls.push("attach");
        state.linked = true;
        return sub;
      },
    },
    unregister: async () => { calls.push("unregister"); state.installed = false; return true; },
  };
  const browser = {
    location:{origin:"https://example.invalid"}, isSecureContext:true, PushManager:{}, atob,
    navigator:{
      userAgent:"browser", serviceWorker:{
        getRegistration: async () => state.installed ? reg : undefined,
        register: async (script:string, options:RegistrationOptions) => {
          expect(script).toBe("/footlink-push.js");
          expect(options.scope).toBe("/footlink-push/");
          calls.push("register");
          state.installed = true;
          return reg;
        },
      },
    },
    matchMedia: () => ({matches:state.standalone}),
    Notification:{
      permission:"default",
      requestPermission: async () => { calls.push("request"); return state.permission; },
    },
    async fetch(url:string, init:RequestInit) {
      expect(url).toBe("/api/web-push");
      expect(init.redirect).toBe("error");
      expect(init.cache).toBe("no-store");
      if (init.method === "GET") {
        calls.push("config");
        return state.available ? Response.json({publicKey:Buffer.from([4,...Array(64).fill(1)]).toString("base64url")})
          : new Response(null,{status:503});
      }
      expect(init.headers).toEqual({"Content-Type":"application/json"});
      const { action, subscription } = JSON.parse(String(init.body));
      expect(subscription).toEqual(record);
      calls.push(action);
      if (action === "subscribe") state.mine = true;
      if (action === "unsubscribe") state.mine = false;
      return Response.json({ok:true, subscribed:state.mine});
    },
  };
  return { browser, calls, state, client:createPushClient(browser as unknown as Window & typeof globalThis) };
}

test("iOS installation, unconfigured server and denied prompts never create subscriptions", async () => {
  const { client, calls, state, browser } = device();
  browser.navigator.userAgent = "iPhone";
  expect(await client.inspect()).toBe("install");
  expect(calls).toEqual([]);
  state.standalone = true;
  state.available = false;
  expect(await client.inspect()).toBe("unavailable");
  state.available = true;
  expect(await client.inspect()).toBe("off");
  expect(calls).toEqual(["config","config"]);
  state.permission = "denied";
  expect(await client.change("subscribe")).toBe("blocked");
  expect(calls).toEqual(["config","config","request"]);
});

test("one explicit gesture enables the device, test and removal verify current ownership", async () => {
  const { client, calls } = device();
  expect(await client.inspect()).toBe("off");
  const result = client.change("subscribe");
  expect(calls).toEqual(["config","request"]);
  expect(await result).toBe("on");
  expect(await client.change("test")).toBe("on");
  expect(await client.change("unsubscribe")).toBe("off");
  expect(calls).toEqual(["config","request","register","attach","subscribe","status","test","status","unsubscribe","detach","unregister","config"]);
});

test("a registered device with revoked permission can still remove its subscription", async () => {
  const { client, calls, state, browser } = device();
  state.installed = state.linked = state.mine = true;
  browser.Notification.permission = "denied";
  expect(await client.inspect()).toBe("paused");
  expect(await client.change("unsubscribe")).toBe("blocked");
  expect(calls).toEqual(["status","status","unsubscribe","detach","unregister"]);
});

test("a switched account cannot test, transfer or remove the original server subscription", async () => {
  const { client, calls, state, browser } = device();
  state.installed = state.linked = state.mine = true;
  browser.Notification.permission = "granted";
  expect(await client.inspect()).toBe("on");
  state.mine = false;
  expect(await client.change("test")).toBe("reset");
  expect(await client.change("unsubscribe")).toBe("reset");
  expect(state.linked).toBe(true);
  expect(await client.change("reset")).toBe("off");
  expect(calls).toEqual(["status","status","status","status","detach","unregister","config"]);
});

test("worker ignores payloads, has no fetch handler, opens only the local notifications page", async () => {
  const listeners = new Map<string,(event:unknown) => void>();
  const events: unknown[] = [];
  const self = {
    addEventListener: listeners.set.bind(listeners),
    registration:{ showNotification: async (...args:unknown[]) => events.push(args) },
    clients:{ openWindow: async (url:string) => events.push(url) },
  };
  runInNewContext(readFileSync("public/footlink-push.js","utf8"),{self});
  expect([...listeners.keys()].sort()).toEqual(["notificationclick","push"]);
  const pending: Promise<unknown>[] = [];
  const event = {
    get data() { throw new Error("Do not read payloads"); },
    waitUntil: (p:Promise<unknown>) => pending.push(p),
    notification: { close: () => events.push("close"), data:{url:"https://example.invalid/private"} },
  };
  listeners.get("push")!(event);
  listeners.get("notificationclick")!(event);
  await Promise.all(pending);
  expect(events).toEqual([
    ["풋링크",{body:"새 알림이 있어요. 풋링크에서 확인해 주세요.",icon:"/footlink-192-v4.png"}],
    "close","/notifications",
  ]);
});
