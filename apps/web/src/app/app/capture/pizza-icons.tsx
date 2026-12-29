import type { ReactNode } from "react";

interface PizzaIconProps {
  readonly className?: string;
}

export function PizzaWholeIcon({ className }: PizzaIconProps) {
  return <svg
    aria-hidden="true"
    className={className}
    focusable="false"
    viewBox="0 0 48 48"
    width="48"
    height="48"
    xmlns="http://www.w3.org/2000/svg"
  >
    <circle cx="24" cy="24" r="22" fill="#f8faf0" stroke="#d9f0e9" strokeWidth="2" />
    <circle cx="24" cy="24" r="18.5" fill="#c87928" stroke="#fff4d6" strokeWidth="1.5" />
    <circle cx="24" cy="24" r="15.2" fill="#d94a32" />
    <circle cx="24" cy="24" r="13.8" fill="#f4c95d" stroke="#f8dc83" strokeWidth="1" />
    <path d="M24 10.2V24L14.3 33.7M24 24l12.8 5.3M24 24l8.4-11" fill="none" stroke="#c88b35" strokeLinecap="round" strokeWidth="1.15" opacity="0.78" />
    <g fill="#bc342b" stroke="#8e2825" strokeWidth="0.65">
      <circle cx="18" cy="17.3" r="3.15" />
      <circle cx="30.8" cy="18.2" r="3.15" />
      <circle cx="29.4" cy="31.2" r="3.15" />
      <circle cx="16.8" cy="29" r="3.15" />
    </g>
    <g fill="#f47a62" opacity="0.8">
      <ellipse cx="17.2" cy="16.3" rx="0.9" ry="0.55" transform="rotate(-30 17.2 16.3)" />
      <ellipse cx="30" cy="17.2" rx="0.9" ry="0.55" transform="rotate(-30 30 17.2)" />
      <ellipse cx="28.6" cy="30.2" rx="0.9" ry="0.55" transform="rotate(-30 28.6 30.2)" />
      <ellipse cx="16" cy="28" rx="0.9" ry="0.55" transform="rotate(-30 16 28)" />
    </g>
    <g fill="#3f8f4d" stroke="#26713c" strokeWidth="0.55">
      <path d="M22 14.2c2.5.2 3.8 1.6 3.4 4-2.5-.2-3.8-1.6-3.4-4Z" />
      <path d="M32.5 24.2c2.5-.4 4.1.7 4.3 3.1-2.5.4-4.1-.7-4.3-3.1Z" />
      <path d="M20.3 32.8c-2.1 1.4-4 1-5.2-1.1 2.1-1.4 4-1 5.2 1.1Z" />
    </g>
    <g fill="#fff0b5" opacity="0.9">
      <circle cx="24.8" cy="27.5" r="1" />
      <circle cx="13.6" cy="22.4" r="0.8" />
      <circle cx="34.6" cy="34" r="0.75" />
    </g>
  </svg>;
}

export function PizzaHalvesIcon({ className }: PizzaIconProps) {
  return <svg
    aria-hidden="true"
    className={className}
    focusable="false"
    viewBox="0 0 48 48"
    width="48"
    height="48"
    xmlns="http://www.w3.org/2000/svg"
  >
    <circle cx="24" cy="24" r="22" fill="#f8faf0" stroke="#d9f0e9" strokeWidth="2" />
    <circle cx="24" cy="24" r="18.5" fill="#c87928" stroke="#fff4d6" strokeWidth="1.5" />
    <circle cx="24" cy="24" r="15.2" fill="#d94a32" />
    <path d="M24 10.2a13.8 13.8 0 0 0 0 27.6Z" fill="#f4c95d" />
    <path d="M24 10.2a13.8 13.8 0 0 1 0 27.6Z" fill="#f6d46f" />
    <circle cx="24" cy="24" r="13.8" fill="none" stroke="#f8dc83" strokeWidth="1" />
    <path d="M24 9.8v28.4" fill="none" stroke="#fff7dd" strokeWidth="2.8" />
    <path d="M24 10.1v27.8" fill="none" stroke="#9b5f2d" strokeWidth="1.05" strokeDasharray="1.3 1.4" />
    <g fill="#bc342b" stroke="#8e2825" strokeWidth="0.65">
      <circle cx="17.5" cy="17.5" r="3.05" />
      <circle cx="15.2" cy="26.5" r="3.05" />
      <circle cx="19" cy="33.1" r="2.65" />
    </g>
    <g fill="#f47a62" opacity="0.8">
      <ellipse cx="16.7" cy="16.5" rx="0.9" ry="0.55" transform="rotate(-30 16.7 16.5)" />
      <ellipse cx="14.4" cy="25.5" rx="0.9" ry="0.55" transform="rotate(-30 14.4 25.5)" />
      <ellipse cx="18.3" cy="32.2" rx="0.8" ry="0.5" transform="rotate(-30 18.3 32.2)" />
    </g>
    <g fill="none" stroke="#3f8f4d" strokeLinecap="round" strokeWidth="2.3">
      <path d="M28.2 15.4c3.2-1.3 5.7-.6 7.3 1.7" />
      <path d="M28.7 29.6c3.1-1 5.7-.1 7.1 2.3" />
    </g>
    <g fill="#eee2c2" stroke="#9a7653" strokeWidth="0.65">
      <path d="M29.1 20.3c1.1-2.2 4.5-2.4 5.8-.3.9 1.5-.1 3-1.8 3.4l.2 2.5-2.1.2-.3-2.5c-1.8-.2-2.6-1.8-1.8-3.3Z" />
      <path d="M27.6 34.1c.9-1.9 3.9-2.1 5-.2.8 1.3-.1 2.6-1.5 3l.1 1-3.4-1.1.9-.5c-1.5-.2-1.9-1.3-1.1-2.2Z" />
    </g>
    <g fill="#f2b632" stroke="#d18a20" strokeWidth="0.5">
      <path d="m29 25 2.4-1.1 1.8 2-1.2 2.4-2.7-.3Z" />
      <path d="m34.7 22.8 2-.5 1.1 1.8-1.2 1.8-2.1-.7Z" />
    </g>
  </svg>;
}

/* Line icons of the guided pizza steps, same stroke style as `GroupBowlIcon`. */
function LineIcon({ className = "size-5", children }: PizzaIconProps & { readonly children: ReactNode }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"
    className={className} aria-hidden="true" focusable="false">{children}</svg>;
}

export function ChefHatIcon(props: PizzaIconProps) {
  return <LineIcon {...props}>
    <path d="M7 14.5A4 4 0 0 1 7.5 6.6a4.8 4.8 0 0 1 9 0 4 4 0 0 1 .5 7.9V20H7v-5.5ZM7 17h10" />
  </LineIcon>;
}

export function RestoreIcon(props: PizzaIconProps) {
  return <LineIcon {...props}><path d="M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></LineIcon>;
}

export function PencilIcon(props: PizzaIconProps) {
  return <LineIcon {...props}><path d="m4 20 1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1ZM14.5 6.5l3 3" /></LineIcon>;
}

export function ClipboardIcon(props: PizzaIconProps) {
  return <LineIcon {...props}>
    <path d="M9 4H6v17h12V4h-3M9 3h6v3H9zM9 11h6M9 15h6" />
  </LineIcon>;
}

/** A pizza with one side filled: `left` for half A, `right` for half B, none for a whole one. */
export function PizzaSliceIcon({ side, className }: PizzaIconProps & { readonly side: "left" | "right" | "whole" }) {
  return <LineIcon {...(className === undefined ? {} : { className })}>
    {side !== "whole" && <path d={side === "left" ? "M12 3a9 9 0 0 0 0 18Z" : "M12 3a9 9 0 0 1 0 18Z"} fill="currentColor" fillOpacity="0.3" />}
    <circle cx="12" cy="12" r="9" />
    {side === "whole" ? <path d="M12 3v9l-7.8 4.5M12 12l7.8 4.5" /> : <path d="M12 3v18" />}
  </LineIcon>;
}

export function PizzaWedgeIcon(props: PizzaIconProps) {
  return <LineIcon {...props}>
    <path d="M12 21 4.5 7.5a15 15 0 0 1 15 0L12 21ZM6 10a13 13 0 0 1 12 0M10 12.5h.01M13.5 14h.01" />
  </LineIcon>;
}

export function PriceTagIcon(props: PizzaIconProps) {
  return <LineIcon {...props}><path d="M4 4h7l9 9-7 7-9-9V4ZM8 8h.01" /></LineIcon>;
}
