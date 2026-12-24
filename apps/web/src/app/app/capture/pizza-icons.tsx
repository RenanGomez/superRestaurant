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
