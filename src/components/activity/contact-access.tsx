"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { Button, type ButtonProps } from "@/components/ui/button";
import { buildContactActions, resolveContactType, type ContactAction } from "@/lib/contact";
import { nextLifecycleChange, projectLifecycle } from "@/lib/lifecycle";
import { canViewSharedContact } from "@/lib/shared-contact";
import { getReleasedHref } from "@/lib/supabase/released";
import type { DemoAppState, Match, ParticipationRequest } from "@/lib/types";

export function useLifecycleClock(snapshot: DemoAppState, initial?: number) {
  const [clock, setClock] = useState(() => initial ?? Date.now());
  useEffect(() => {
    const tick = () => setClock(Date.now());
    const frame = window.requestAnimationFrame(tick);
    window.addEventListener("focus", tick);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("focus", tick);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  useEffect(() => {
    const next = nextLifecycleChange(snapshot, clock);
    const timer = window.setTimeout(() => setClock(Date.now()), Math.min(60_000, Math.max(1, next - Date.now())));
    return () => window.clearTimeout(timer);
  }, [snapshot, clock]);
  const state = useMemo(() => projectLifecycle(snapshot, clock), [snapshot, clock]);
  return { state, clock, setClock };
}

type Option = Omit<ContactAction, "href"> & { href?: string };
const options: Record<ParticipationRequest["entry_channel"], Option[]> = {
  phone: [{ kind: "call", label: "전화하기" }, { kind: "sms", label: "문자 보내기" }],
  openchat: [{ kind: "openchat", label: "오픈채팅 열기" }],
  request_only: [],
};

export function useContactAccess(
  viewer: string | undefined,
  request: ParticipationRequest | undefined,
  match: Match | null,
  now: number,
  live: boolean,
) {
  const [revoked, setRevoked] = useState<ParticipationRequest>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const pendingRead = useRef<AbortController | null>(null);
  useEffect(() => {
    function abort() { pendingRead.current?.abort(); }
    document.addEventListener("visibilitychange", abort);
    return () => {
      document.removeEventListener("visibilitychange", abort);
      abort();
    };
  }, [request, viewer]);

  function allowed() {
    return request && request !== revoked && canViewSharedContact(viewer, request, match, Date.now());
  }

  let actions: Option[] = [];
  if (request && request !== revoked && canViewSharedContact(viewer, request, match, now)) {
    if (live) {
      if (request.contact_released) actions = options[request.entry_channel] ?? [];
    } else {
      const value = request.accepted_contact_link;
      actions = buildContactActions(resolveContactType(request.entry_channel, value), value);
    }
  }

  async function open(action: Option) {
    if (!live || !request || !match || !allowed() || pendingRead.current) return;
    const controller = new AbortController();
    pendingRead.current = controller;
    const timeout = window.setTimeout(() => controller.abort("timeout"), 6_000);
    setPending(true);
    setError("");
    try {
      const { createBrowserSupabaseClient } = await import("@/lib/supabase/browser");
      if (controller.signal.aborted) return;
      const href = await getReleasedHref(createBrowserSupabaseClient(), viewer, request, match, action.kind, controller.signal);
      if (controller.signal.aborted || document.visibilityState !== "visible") return;
      if (!href || !allowed()) {
        setRevoked(request);
        return;
      }
      // Never put the number or chat link in a reusable live anchor.
      window.location.assign(href);
    } catch {
      if (!controller.signal.aborted) setError("연락 권한을 확인하지 못했어요. 다시 시도해 주세요.");
    } finally {
      window.clearTimeout(timeout);
      if (controller.signal.reason === "timeout") setError("확인이 지연됐어요. 다시 시도해 주세요.");
      pendingRead.current = null;
      setPending(false);
    }
  }
  return { actions, allowed, open, pending, error };
}

export function ContactButton({
  access, action, children, ...props
}: Pick<ButtonProps, "size" | "variant" | "className"> & {
  access: ReturnType<typeof useContactAccess>;
  action: Option;
  children?: ReactNode;
}) {
  const label = <>{children}{action.label}</>;
  // Only the local demo supplies a static destination.
  if (action.href) {
    return (
      <Button {...props} asChild>
        <a href={action.href} target={action.kind === "openchat" ? "_blank" : undefined}
          rel="noreferrer" onClick={(event) => { if (!access.allowed()) event.preventDefault(); }}>
          {label}
        </a>
      </Button>
    );
  }
  return (
    <Button {...props} type="button" aria-busy={access.pending} disabled={access.pending}
      onClick={() => void access.open(action)}>
      {label}
    </Button>
  );
}
