import clsx from "clsx";
import { safeImageUrl } from "../../lib/urlSafety";

function initials(name) {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export default function Avatar({
  src,
  name,
  size = "md",
  ring = false,
  className,
  label,
  ...props
}) {
  const safeSrc = safeImageUrl(src);
  return (
    <span
      className={clsx("avatar", size && `avatar--${size}`, ring && "avatar--ring", className)}
      aria-label={label || undefined}
      aria-hidden={label ? undefined : true}
      {...props}
    >
      {safeSrc ? <img src={safeSrc} alt="" loading="lazy" /> : initials(name)}
    </span>
  );
}
