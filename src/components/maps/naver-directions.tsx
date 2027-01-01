"use client";

import { useState, useSyncExternalStore } from "react";
import { Copy, ExternalLink, Navigation } from "lucide-react";

import { Button } from "@/components/ui/button";
import { naverLinks, type MapDestination } from "@/lib/naver-map-links";

function platform() {
  if (/Android/i.test(navigator.userAgent)) return "android";
  if (/iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1)) return "ios";
  return "web";
}

const subscribe = () => () => {};
const web = () => "web" as const;

export function NaverDirections(venue: MapDestination) {
  const device = useSyncExternalStore(subscribe, platform, web);
  const links = naverLinks(venue, device, device === "web" ? "" : window.location.origin);
  const [copied, setCopied] = useState<{ address: string; ok: boolean }>();
  const [opened, setOpened] = useState(false);

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(venue.address);
      setCopied({ address: venue.address, ok: true });
    } catch {
      setCopied({ address: venue.address, ok: false });
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {links.app && (
          <Button asChild size="sm" className="grow basis-full gap-1.5">
            <a href={links.app} referrerPolicy="no-referrer" onClick={() => setOpened(true)}>
              <Navigation size={16} aria-hidden />네이버 지도 길찾기
            </a>
          </Button>
        )}
        <Button asChild size="sm" variant="subtle" className="grow gap-1.5">
          <a href={links.web} target="_blank" rel="noopener noreferrer">
            네이버 지도에서 보기<ExternalLink size={15} aria-hidden />
          </a>
        </Button>
        <Button type="button" size="sm" variant="secondary" className="grow gap-1.5" onClick={copyAddress}>
          <Copy size={15} aria-hidden />주소 복사
        </Button>
      </div>
      {opened && links.app && (
        <p className="text-sm text-[#47566e]">
          앱이 열리지 않으면 위의 웹 지도를 이용하거나{" "}
          <a className="font-bold underline" target="_blank" rel="noopener noreferrer"
            href={device === "ios" ? "https://apps.apple.com/kr/app/id311867728" :
              "https://play.google.com/store/apps/details?id=com.nhn.android.nmap"}>네이버 지도 앱을 설치</a>해 주세요.
        </p>
      )}
      <div role="status" className="text-sm text-[#47566e] empty:hidden">
        {copied?.address === venue.address && (copied.ok ? "주소를 복사했어요." : (
          <label>
            아래 주소를 길게 눌러 복사하세요.
            <input readOnly aria-label="경기장 주소 복사" value={venue.address}
              className="mt-1 min-h-11 w-full min-w-0 rounded-xl border px-2"
              onFocus={(e) => e.currentTarget.select()} />
          </label>
        ))}
      </div>
    </div>
  );
}
