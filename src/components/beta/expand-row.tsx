import type { ReactNode } from "react";
import { ChevronDown, type LucideIcon } from "lucide-react";

import styles from "./expand-row.module.css";

export function ExpandRow({ children, icon: Icon }: { children: ReactNode; icon?: LucideIcon }) {
  return (
    <summary className={styles.row}>
      {Icon && <Icon aria-hidden size={20} className="shrink-0 text-[#244ff1]" />}
      {children}
      <ChevronDown aria-hidden size={18} className={styles.arrow} />
    </summary>
  );
}
