"use client";

import { Check, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

const sections = [
  { id: "schedule", name: "일정·장소", title: "경기 일정과 장소" },
  { id: "players", name: "모집", title: "모집 조건" },
  { id: "terms", name: "비용", title: "참가비와 이용 조건" },
  { id: "contact", name: "연락", title: "연락처와 안내 사항" },
];

export function SectionHeading({ index }: { index: number }) {
  return (
    <h2 id={sections[index].id + "-title"} className="flex items-center gap-2.5 text-lg font-extrabold tracking-tight sm:text-xl">
      <span aria-hidden className="inline-flex items-center rounded-lg bg-accent-soft px-2 py-1 text-sm font-extrabold text-accent tabular-nums">
        {String(index + 1).padStart(2, "0")}
      </span>
      {sections[index].title}
    </h2>
  );
}

export function useActiveSection() {
  const [current, setCurrent] = useState(0);
  useEffect(() => {
    const nodes = sections.map(({ id }) => document.getElementById(id));
    let frame = 0;
    function measure() {
      frame = 0;
      const pageEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
      const active = nodes.reduce((index, node, i) =>
        node && node.getBoundingClientRect().top < Math.max(155, window.innerHeight * 0.3) ? i : index, 0);
      setCurrent(pageEnd ? sections.length - 1 : active);
    }
    function update() {
      if (!frame) frame = window.requestAnimationFrame(measure);
    }
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  return current;
}

export function SectionNavigation({ desktop = false, complete, current }: {
  desktop?: boolean; complete: boolean[]; current: number;
}) {
  return (
    <nav aria-label="모집 항목 바로가기" className={desktop
      ? "mb-4 hidden border-b border-[#e4e8f0] pb-4 min-[960px]:grid"
      : "sticky top-0 z-20 grid grid-cols-[1.35fr_1fr_1fr_1fr] gap-1 bg-background py-2 min-[960px]:hidden"}>
      {sections.map(({ id, title, name }, index) => (
        <a key={id} href={"#" + id} aria-current={current === index ? "location" : undefined}
          className={cn("flex min-h-11 min-w-0 items-center rounded-xl font-bold tracking-tight transition-colors",
            desktop ? "justify-start gap-2.5 px-2.5 text-sm" : "justify-center gap-1 text-[13px] min-[380px]:text-sm",
            !desktop && "rounded-none border-b-[3px]",
            current === index ? (desktop ? "bg-accent-soft text-accent" : "border-accent text-accent")
              : "border-border text-muted hover:bg-[#e9edf4]")}>
          {complete[index]
            ? <><Check aria-hidden size={14} strokeWidth={3} /><span className="sr-only">입력 완료</span></>
            : <span aria-hidden className="text-xs tabular-nums">{index + 1}</span>}
          {desktop ? title : name}
          {desktop && <ChevronRight size={15} aria-hidden className="ml-auto" />}
        </a>
      ))}
    </nav>
  );
}
