"use client";

import { RetryPanel } from "@/components/app/retry-panel";

export default function AppError({ reset }: { reset: () => void }) {
  return <main className="px-4"><RetryPanel reset={reset} /></main>;
}
