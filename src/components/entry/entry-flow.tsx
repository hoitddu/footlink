import Image from "next/image";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, MapPin, Plus, UserRound } from "lucide-react";
import { Wordmark } from "@/components/app/wordmark";
import styles from "./entry.module.css";

export function EntryFlow() {
  return (
    <main className={styles.entry}>
      <div className={styles.photograph}>
        <Image src="/kickoff-v1.webp" priority unoptimized fill alt="" />
      </div>
      <div className={styles.container}>
        <header className={styles.head}>
          <Wordmark inverse />
          <Link href="/activity" prefetch={false}><UserRound size={17} />내 활동</Link>
        </header>
        <div className={styles.intro}>
          <div className={styles.location}><MapPin size={17} strokeWidth={2.6} />수원시<span/> 축구 · 풋살</div>
          <h1>오늘, 누구와<br /><em>뛸까요?</em></h1>
          <p>가까운 경기에서 함께 뛸 사람을 찾아보세요.</p>
        </div>
        <div className={styles.actions}>
          <Link href="/home">경기 찾기 <ArrowRight size={24} strokeWidth={2.6}/></Link>
          <Link href="/create" prefetch={false}><Plus size={20} strokeWidth={2.4}/>용병 모집하기</Link>
        </div>
        <footer>
          <Link href="/privacy" prefetch={false}>이용 규칙과 개인정보 처리 안내 <ArrowUpRight size={14} /></Link>
        </footer>
      </div>
    </main>
  );
}
