import Link from "next/link";
import Icon, { type IconName } from "@/components/v2/ui/Icon";

type Props = {
  icon?: IconName;
  title: string;
  text?: React.ReactNode;
  ctaLabel?: string;
  href?: string;
  onClick?: () => void;
};

/** Stato vuoto: icona, titolo, testo e CTA opzionale (link o azione). */
export default function EmptyState({ icon = "info", title, text, ctaLabel, href, onClick }: Props) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-6 text-center">
      <span className="text-[color:var(--hmr-muted)]">
        <Icon name={icon} size={28} />
      </span>
      <p className="text-sm font-semibold">{title}</p>
      {text ? <p className="text-[12.5px] text-[color:var(--hmr-muted)]">{text}</p> : null}
      {ctaLabel && href ? (
        <Link href={href} className="ui-btn mt-1 min-h-[44px]">
          {ctaLabel}
        </Link>
      ) : null}
      {ctaLabel && !href && onClick ? (
        <button type="button" className="ui-btn mt-1 min-h-[44px]" onClick={onClick}>
          {ctaLabel}
        </button>
      ) : null}
    </div>
  );
}
