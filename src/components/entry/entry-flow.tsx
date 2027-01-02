"use client";

import Image from "next/image";
import Link from "next/link";
import { countDiscovery } from "@/lib/beta-events";
import { useEffect, useState, type ReactNode } from "react";
import { ArrowRight, ArrowUpRight, Clock3, MapPin, Plus, RotateCw, Ticket, UserRound } from "lucide-react";
import { Wordmark } from "@/components/app/wordmark";
import { isDemoDataSource } from "@/lib/app-config";
import { getSportLabel } from "@/lib/constants";
import { kickoffLabel, matchSummary, type EntryTicket } from "@/lib/entry-ticket";
import { InviteGuide } from "./invite-guide";
import { TryMatch } from "./try-match";
import { useTicket } from "./use-ticket";
import styles from "./entry.module.css";

type Mode = "play" | "host";

function TicketCard({ heading, badge, title, detail, action, available = false }: {
  heading: ReactNode; badge: string; title: string; detail: string; action: ReactNode; available?: boolean;
}) {
  return (
    <section className={styles.ticket}>
      <div className={styles.ticketHead}>
        <div>{heading}</div>
        <span className={available ? styles.remaining : undefined}>{badge}</span>
      </div>
      <div className={styles.ticketMain}>
        <div><h2>{title}</h2><p>{detail}</p></div>
        {action}
      </div>
    </section>
  );
}

function Schedule({ ticket, show }: { ticket: EntryTicket; show: (mode: Mode) => void }) {
  const { match, access, asOf } = ticket;
  const member = access === "member";
  const restricted = access === "suspended";
  const open = access === "guest" && ticket.signup === "open";
  const limit = ticket.signup === "full" ? "회원 정원 100명이 찼어요" : ticket.signup === "reserved" ? "남은 가입 자리는 초대용으로 예약돼 있어요" : "";
  const previewOnly = !open && ticket.invitesOpen === false;
  const invite = restricted ? <Link href="/account" prefetch={false}>계정 상태 확인</Link> :
    open ? <Link href="/signup" prefetch={false}>회원가입</Link> : <InviteGuide />;
  const create = <Link href="/create" prefetch={false} className={styles.action}>용병 모집하기<ArrowRight aria-hidden /></Link>;
  return <>
    {match ? (
      <TicketCard
        heading={<><Clock3 size={17} aria-hidden /><span><time dateTime={match.start_at}>{kickoffLabel(match.start_at, asOf)}</time> · {getSportLabel(match.sport_type ?? "futsal")}</span></>}
        badge={match.remaining_slots + "자리 남음"} available
        title={match.title} detail={limit ? matchSummary(match) + " · " + limit : previewOnly ? matchSummary(match) + " · 신규 가입 중지" : matchSummary(match)}
        action={<Link href={"/match/" + encodeURIComponent(match.id)} prefetch={false} className={styles.action}>이 경기 보기<ArrowRight aria-hidden /></Link>}
      />
    ) : open ? (
      <TicketCard
        heading={<><Ticket size={18} aria-hidden />수원 경기</>}
        badge="가입 가능" available
        title="함께 뛸 팀과 선수를 찾아보세요"
        detail="초대 코드 없이 가입하고 직접 경기를 모집할 수 있어요."
        action={<Link href="/signup" prefetch={false} className={styles.action}>회원가입<ArrowRight aria-hidden /></Link>}
      />
    ) : (
      <TicketCard
        heading={<><Ticket size={18} aria-hidden />수원 경기 초대</>}
        badge={member ? "모집 가능" : restricted ? "이용 제한" : limit ? "일반 가입 마감" : previewOnly ? "초대 준비 중" : ticket.invitesOpen ? "초대 필요" : "미리보기"}
        title={member ? "수원에서 첫 경기를 열어보세요" : restricted ? "계정 상태를 확인해 주세요" : limit || "신청도 모집도 직접 체험해 보세요"}
        detail={member ? "7일 내 모집 경기가 없어요. 예약한 구장을 등록해 보세요." : restricted ? "현재 참가 신청과 용병 모집이 제한돼요." : limit ? "기존 회원은 로그인하고 계속 이용할 수 있어요." : previewOnly ? "지금은 신규 초대를 받지 않아요. 가상 경기에서 신청부터 확정까지 해보세요." : "7일 내 수원에서 모집 중인 경기는 없어요."}
        action={member ? create : restricted ?
          <Link href="/account" prefetch={false} className={styles.action}>계정 상태 확인<ArrowRight aria-hidden /></Link> :
          <button className={styles.action} onClick={() => show("play")} aria-haspopup="dialog">예시 경기 둘러보기<ArrowRight aria-hidden /></button>}
      />
    )}
    <nav className={styles.aux} aria-label="경기 메뉴">
      {open && !match ? <button onClick={() => show("play")} aria-haspopup="dialog">예시 경기 둘러보기</button> : match || member || restricted ? <Link href="/home" prefetch={false}>전체 경기 보기</Link> : invite}
      {match ? member ? <Link href="/create" prefetch={false}><Plus size={16} aria-hidden />용병 모집하기</Link> : invite :
        <button onClick={() => show("host")} aria-haspopup="dialog">모집 방법 보기</button>}
    </nav>
  </>;
}

export function EntryFlow() {
  const { state, retry } = useTicket();
  const [tour, setTour] = useState<Mode | null>(null);
  const [visitor, setVisitor] = useState(false);
  const demo = isDemoDataSource();
  const ticket = demo && visitor ? { access: "guest" as const, match: null, invitesOpen: false, asOf: 0 } : state;
  const loading = ticket === "loading";
  const availability = typeof ticket === "string" ? undefined : ticket.invitesOpen;
  useEffect(()=>{
    if (typeof availability === "boolean") countDiscovery(availability ? "entry" : "closed");
  },[availability]);
  return (
    <main className={styles.entry} data-invites-open={typeof ticket !== "string" ? ticket.invitesOpen : undefined}>
      <div className={styles.container}>
        <header className={styles.head}>
          <Wordmark inverse />
          {demo ? (
            <button className={styles.switch} onClick={() => setVisitor(v => !v)}>{visitor ? "회원 시안" : "첫 방문자 시안"}</button>
          ) : typeof ticket !== "string" && !ticket.match && ticket.access === "guest" && ticket.invitesOpen === true &&
            <Link href="/home" prefetch={false}>경기 찾기</Link>}
          {!demo && typeof ticket !== "string" && ticket.access === "guest"
            ? <Link href="/account" prefetch={false}><UserRound size={17} aria-hidden />로그인</Link>
            : <Link href="/activity" prefetch={false}><UserRound size={17} aria-hidden />내 활동</Link>}
        </header>
        <div className={styles.intro}>
          <div className={styles.location}><MapPin size={16} strokeWidth={2.6} aria-hidden />수원시<i aria-hidden />축구 · 풋살{demo && <b>예시</b>}</div>
          <h1>우리 팀<br /><em>빈자리 채우기</em></h1>
          <p>사람이 부족하면 모집하고, 뛰고 싶으면 신청하세요.</p>
        </div>
        <div className={styles.field}>
          <div className={styles.photograph}>
            <Image src="/kickoff-1080.webp" preload fetchPriority="high" unoptimized fill alt="" />
          </div>
        </div>
        <div className={styles.schedule} aria-live="polite" aria-busy={loading}>
          {typeof ticket !== "string" ? <Schedule ticket={ticket} show={setTour} /> : <>
            <TicketCard heading={<><Ticket size={18} aria-hidden />수원 경기 초대</>}
              badge={loading ? "조회 중" : "연결 확인"}
              title={loading ? "다음 경기를 찾고 있어요" : "경기를 불러오지 못했어요"}
              detail={loading ? "수원에서 7일 안에 열리는 경기를 확인해요." : "연결 상태를 확인하고 다시 시도해 주세요."}
              action={loading ? <div className={styles.placeholder} aria-hidden /> :
                <button className={styles.action} onClick={retry}>다시 불러오기<RotateCw size={20} aria-hidden /></button>}
            />
            <nav className={styles.aux} aria-label="경기 메뉴"><Link href="/home" prefetch={false}>경기 찾기</Link></nav>
          </>}
        </div>
        <footer>
          <Link href="/privacy" prefetch={false}>이용 규칙과 개인정보 처리 안내 <ArrowUpRight size={14} aria-hidden /></Link>
          {!demo && <Link href="/privacy#rights" prefetch={false}>문의하기</Link>}
        </footer>
      </div>
      <TryMatch initial={tour ?? "play"} open={tour !== null} onOpenChange={open => { if (!open) setTour(null); }} />
    </main>
  );
}
