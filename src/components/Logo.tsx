import Link from "next/link";
import { cn } from "@/lib/cn";

export function Logo({
  className,
  compact = false,
  href = "/dashboard",
}: {
  className?: string;
  compact?: boolean;
  href?: string | null;
}) {
  const content = (
    <>
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[11px] bg-accent text-white shadow-[0_8px_18px_-8px_rgba(229,82,45,0.95)]">
        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M12 3 3 7.5 12 12l9-4.5L12 3Z" fill="currentColor" />
          <path
            d="m3.6 12 8.4 4.2 8.4-4.2"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.72"
          />
          <path
            d="m3.6 16.4 8.4 4.2 8.4-4.2"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.42"
          />
        </svg>
      </span>
      {!compact && (
        <span className="leading-none">
          <span className="block text-[18px] font-extrabold tracking-[-0.03em]">OpsDeck</span>
          <span className="mt-1.5 block font-mono text-[8.5px] font-semibold tracking-[0.24em] uppercase opacity-55">
            Operations control
          </span>
        </span>
      )}
    </>
  );

  const classes = cn("inline-flex items-center gap-2.5", className);
  if (!href) return <span className={classes}>{content}</span>;
  return (
    <Link href={href} className={classes} aria-label="OpsDeck home">
      {content}
    </Link>
  );
}
