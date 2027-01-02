"use client";

import { useEffect, useRef, useState } from "react";

const scope = "/footlink-push/";
const script = "/footlink-push.js";
type State = "checking" | "install" | "unsupported" | "blocked" | "paused" | "unavailable" | "off" | "on" | "reset" | "error";
type Action = "subscribe" | "unsubscribe" | "test" | "reset" | "refresh";

async function activated(reg: ServiceWorkerRegistration) {
  // This worker deliberately has its own scope. It never controls the account page.
  if (reg.active?.state === "activated") return;
  const worker = reg.installing ?? reg.waiting ?? reg.active;
  if (!worker) throw new Error();
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => finish(false), 12000);
    function finish(ok: boolean) {
      clearTimeout(timer);
      worker?.removeEventListener("statechange", changed);
      if (ok) resolve();
      else reject(new Error());
    }
    function changed() {
      if (worker?.state === "activated" || worker?.state === "redundant") finish(worker.state === "activated");
    }
    worker.addEventListener("statechange", changed);
    changed();
  });
}

export function createPushClient(browser: Window & typeof globalThis) {
  const { navigator, Notification } = browser;
  let key: Uint8Array<ArrayBuffer> | undefined;

  async function registration() {
    const reg = await navigator.serviceWorker.getRegistration(scope);
    // A site-wide worker can also match this URL. Never reset an unrelated worker.
    return reg?.scope === browser.location.origin + scope ? reg : undefined;
  }

  function request(body?: string) {
    return browser.fetch("/api/web-push", {
      method: body ? "POST" : "GET", body,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      credentials: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(12000),
    });
  }

  async function post(action: "subscribe" | "unsubscribe" | "test" | "status", sub: PushSubscription) {
    const response = await request(JSON.stringify({ action, subscription: sub.toJSON() }));
    if (!response.ok) throw new Error();
    const result = await response.json();
    if (result?.ok !== true || typeof result.subscribed !== "boolean") throw new Error();
    return result.subscribed as boolean;
  }

  async function inspect(): Promise<State> {
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    if (ios && !("standalone" in navigator && navigator.standalone) &&
      !browser.matchMedia("(display-mode: standalone)").matches) return "install";
    if (!browser.isSecureContext || !navigator.serviceWorker || !browser.PushManager || !Notification) return "unsupported";
    const existing = await (await registration())?.pushManager.getSubscription();
    if (existing) {
      if (!await post("status",existing)) return "reset";
      return Notification.permission === "granted" ? "on" : "paused";
    }
    if (Notification.permission === "denied") return "blocked";
    const response = await request();
    if (response.status === 503) return "unavailable";
    if (!response.ok) throw new Error();
    const { publicKey } = await response.json();
    if (typeof publicKey !== "string") throw new Error();
    const bytes = browser.atob(publicKey.replace(/-/g,"+").replace(/_/g,"/"));
    if (bytes.length !== 65 || bytes.charCodeAt(0) !== 4) throw new Error();
    key = Uint8Array.from(bytes, char => char.charCodeAt(0));
    return "off";
  }

  async function change(action: Action): Promise<State> {
    if (action === "refresh") return inspect();
    if (action === "subscribe") {
      if (!key) throw new Error();
      // Keep the permission prompt in the button gesture, before any network await.
      if (Notification.permission !== "granted") {
        const permission = await Notification.requestPermission();
        if (permission !== "granted") return permission === "denied" ? "blocked" : "off";
      }
      const reg = await navigator.serviceWorker.register(script,{ scope });
      await activated(reg);
      if (await reg.pushManager.getSubscription()) return inspect();
      const sub = await reg.pushManager.subscribe({ userVisibleOnly:true, applicationServerKey:key });
      if (!await post("subscribe",sub)) return "reset";
      return "on";
    }

    const reg = await registration();
    const sub = await reg?.pushManager.getSubscription();
    if (!reg || !sub) return inspect();
    const mine = await post("status",sub);
    if (action === "test") return mine && await post("test",sub) ? "on" : "reset";
    if (mine !== (action === "unsubscribe")) return mine ? "on" : "reset";
    if (mine && await post("unsubscribe",sub)) throw new Error();
    await sub.unsubscribe();
    if (await reg.pushManager.getSubscription()) throw new Error();
    await reg.unregister();
    return inspect();
  }

  return { inspect, change };
}

const help: Record<State,string> = {
  checking: "이 기기의 알림 설정을 확인하고 있어요.",
  install: "아이폰·아이패드는 Safari에서 공유 버튼을 누르고 ‘홈 화면에 추가’를 선택하세요. 홈 화면의 풋링크를 열고 로그인한 뒤 계정 관리에서 알림을 켜세요.",
  unsupported: "이 브라우저에서는 푸시 알림을 지원하지 않아요. 풋링크의 알림 화면에서 확인해 주세요.",
  blocked: "알림 권한이 차단됐어요. 기기나 브라우저 설정에서 풋링크 알림을 허용한 뒤 다시 확인해 주세요.",
  paused: "등록된 기기에서 알림 권한이 꺼져 있어요. 설정에서 알림을 허용한 뒤 다시 확인하거나 기기 등록을 해제하세요.",
  unavailable: "푸시 알림을 준비하고 있어요. 지금은 풋링크의 알림 화면에서 확인해 주세요.",
  off: "선택 사항이에요. 동의하면 이 브라우저의 알림 주소와 키를 풋링크에 저장하고 브라우저의 푸시 서비스를 통해 새 알림을 알려드려요. 언제든 끌 수 있어요.",
  on: "이 기기에 새 알림이 있다는 안내만 표시해요. 알림을 누르면 풋링크에서 내용을 확인할 수 있어요.",
  reset: "이 브라우저에 현재 계정과 연결되지 않은 등록이 있어요. 초기화하면 이 기기에서 기존 풋링크 알림 수신이 중지돼요.",
  error: "설정 결과를 확인하지 못했어요. 로그인 상태와 인터넷 연결을 확인하고 다시 시도해 주세요.",
};

export function WebPushSettings() {
  const [state,setState] = useState<State>("checking");
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState("");
  const client = useRef<ReturnType<typeof createPushClient> | null>(null);
  useEffect(() => {
    const current = createPushClient(window);
    client.current = current;
    void current.inspect().catch(() => "error" as const).then(result => {
      if (client.current === current) setState(result);
    });
    return () => { client.current = null; };
  },[]);

  async function act(action: Action) {
    const current = client.current;
    if (!current || busy) return;
    setBusy(true);
    setNotice("");
    try {
      const result = await current.change(action);
      if (client.current !== current) return;
      setState(result);
      if (action === "test" && result === "on") setNotice("테스트 알림을 요청했어요. 이 기기에 도착했는지 확인해 주세요.");
    } catch {
      setState("error");
    } finally {
      setBusy(false);
    }
  }

  const button = (action: Action, label: string) => (
    <button type="button" className="min-h-11 font-bold text-[#244ff1] disabled:text-muted"
      disabled={busy} onClick={() => void act(action)}>{label}</button>
  );
  return (
    <section className="surface-card min-w-0 px-4 py-4 text-sm leading-6 sm:px-6">
      <h2 className="text-base font-extrabold">이 기기의 푸시 알림{state === "on" ? " · 켜짐" : state === "off" ? " · 꺼짐" : ""}</h2>
      <p className="mt-2 text-muted" role="status">{busy ? "확인 중…" : notice || help[state]}</p>
      <div className="flex flex-wrap gap-x-5">
        {state === "off" && button("subscribe","동의하고 푸시 알림 켜기")}
        {state === "on" && button("test","이 기기로 테스트 알림 보내기")}
        {(state === "on" || state === "paused") && button("unsubscribe","푸시 알림 끄기")}
        {state === "reset" && button("reset","이 기기 등록 초기화")}
        {["blocked","paused","error","unavailable"].includes(state) && button("refresh","다시 확인")}
      </div>
    </section>
  );
}
