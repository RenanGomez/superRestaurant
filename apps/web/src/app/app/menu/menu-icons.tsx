"use client";

import type { ReactNode } from "react";

interface IconProps {
  readonly className?: string | undefined;
  readonly size?: number | undefined;
}

function Svg({ children, className, size = 20 }: IconProps & { readonly children: ReactNode }): ReactNode {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className}>
      {children}
    </svg>
  );
}

export function MenuIconPizza({ className, size }: IconProps): ReactNode {
  return <Svg className={className} size={size}>
    <path d="M12 3 2.5 20.5c6 1.7 12.4 1.2 19-1.5L12 3Z" />
    <path d="M12 3c.5 6.5 2.7 11.4 6.7 15.2" />
    <circle cx="9.5" cy="12" r="1" fill="currentColor" stroke="none" />
    <circle cx="13" cy="16.5" r="1" fill="currentColor" stroke="none" />
    <circle cx="7" cy="17.5" r=".8" fill="currentColor" stroke="none" />
  </Svg>;
}

export function MenuIconSliders({ className, size }: IconProps): ReactNode {
  return <Svg className={className} size={size}>
    <path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1" />
    <circle cx="15" cy="7" r="2" />
    <circle cx="9" cy="12" r="2" />
    <circle cx="17" cy="17" r="2" />
  </Svg>;
}

export function MenuIconSearch({ className, size }: IconProps): ReactNode {
  return <Svg className={className} size={size}>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </Svg>;
}

export function MenuIconCamera({ className, size }: IconProps): ReactNode {
  return <Svg className={className} size={size}>
    <path d="M4 8.5A2.5 2.5 0 0 1 6.5 6H8l1.2-2h5.6L16 6h1.5A2.5 2.5 0 0 1 20 8.5v8A2.5 2.5 0 0 1 17.5 19h-11A2.5 2.5 0 0 1 4 16.5v-8Z" />
    <circle cx="12" cy="12.5" r="3.2" />
  </Svg>;
}

export function MenuIconTrash({ className, size }: IconProps): ReactNode {
  return <Svg className={className} size={size}>
    <path d="M4 7h16M9 7V4.5h6V7M6.5 7l.8 12.5h9.4L17.5 7M10 11v5M14 11v5" />
  </Svg>;
}

export function MenuIconRuler({ className, size }: IconProps): ReactNode {
  return <Svg className={className} size={size}>
    <path d="m4 15.5 11.5-11.5 4.5 4.5L8.5 20 4 15.5Z" />
    <path d="m8 11.5 2 2M11 8.5l2 2M14 5.5l2 2" />
  </Svg>;
}

export function MenuIconLayers({ className, size }: IconProps): ReactNode {
  return <Svg className={className} size={size}>
    <path d="m12 4 8.5 4.5L12 13 3.5 8.5 12 4Z" />
    <path d="m4 12.5 8 4.2 8-4.2M4 16.5l8 4.2 8-4.2" />
  </Svg>;
}

export function MenuIconReceipt({ className, size }: IconProps): ReactNode {
  return <Svg className={className} size={size}>
    <path d="M6 3.5h12v17l-2.2-1.5-2 1.5-2-1.5-2 1.5-2-1.5-1.8 1.5v-17Z" />
    <path d="M9 8h6M9 12h6M9 16h3" />
  </Svg>;
}

export function MenuIconChecklist({ className, size }: IconProps): ReactNode {
  return <Svg className={className} size={size}>
    <path d="M9 6.5h11M9 12h11M9 17.5h11" />
    <path d="m3.5 6.5 1.5 1.5 2.5-2.5M3.5 12l1.5 1.5L7.5 11M3.5 17.5 5 19l2.5-2.5" />
  </Svg>;
}

export function MenuIconPlus({ className, size }: IconProps): ReactNode {
  return <Svg className={className} size={size}>
    <path d="M12 5v14M5 12h14" />
  </Svg>;
}

export function MenuIconChevron({ className, direction = "down", size }: IconProps & { readonly direction?: "down" | "right" }): ReactNode {
  return <Svg className={className} size={size}>
    <path d={direction === "down" ? "m6 9 6 6 6-6" : "m9 6 6 6-6 6"} />
  </Svg>;
}

export function MenuIconArrowUp({ className, size }: IconProps): ReactNode {
  return <Svg className={className} size={size}>
    <path d="M12 19V5M6 11l6-6 6 6" />
  </Svg>;
}

export function MenuIconArrowDown({ className, size }: IconProps): ReactNode {
  return <Svg className={className} size={size}>
    <path d="M12 5v14M6 13l6 6 6-6" />
  </Svg>;
}
