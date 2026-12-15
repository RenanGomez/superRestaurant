/**
 * Visual design tokens for the mobile POS client.
 *
 * Brand direction: warm terracotta/tomato primary action + deep operational navy
 * trust/chrome + warm linen/stone neutrals. Every foreground/background pair is
 * verified against WCAG AA (>= 4.5:1 for normal text) in `ui-helpers.test.ts`.
 * Touch targets are never smaller than 44 px, and primary actions use 48+ px.
 */
export const colors = Object.freeze({
  // Trust & navigation accent (deep navy)
  accent: "#163A6B",
  accentBorder: "#BDD0E8",
  accentPressed: "#0E284D",
  accentSurface: "#EBF1F8",
  accentText: "#FFFFFF",

  // Surfaces & warm neutrals
  background: "#F7F4F0",
  border: "#DDD5CB",
  borderStrong: "#8C8277",
  surface: "#FFFFFF",
  surfaceElevated: "#FFFFFF",
  surfaceMuted: "#EFE9E1",
  surfacePressed: "#EAE2D8",

  // Brand primary CTA (warm terracotta / roasted tomato)
  brand: "#B83B24",
  brandBorder: "#E6B5AB",
  brandDark: "#8E2A17",
  brandPressed: "#962D1A",
  brandSurface: "#FCEEEB",
  brandText: "#FFFFFF",

  // Dark operational AppBar chrome
  headerBg: "#132B4C",
  headerBorder: "#2D4F7D",
  headerSurface: "#1E3D68",
  headerSurfacePressed: "#274D82",
  headerText: "#FFFFFF",
  headerTextMuted: "#D2DFEF",

  // Semantic states
  danger: "#A61C1C",
  dangerBorder: "#EAB2B2",
  dangerPressed: "#821414",
  dangerSurface: "#FDECEC",
  dangerText: "#FFFFFF",
  disabled: "#6B635B",
  disabledSurface: "#ECE7E0",
  focus: "#0F4C9C",
  focusOnDark: "#F8C555",
  info: "#163A6B",
  infoBorder: "#BDD0E8",
  infoSurface: "#EBF1F8",
  scrim: "rgba(19, 43, 76, 0.56)",
  success: "#166534",
  successBorder: "#A7D7B8",
  successSurface: "#EAF6EE",
  warning: "#92400E",
  warningBorder: "#E9C080",
  warningSurface: "#FEF4E5",

  // Typography
  text: "#1C1917",
  textMuted: "#575049",
  textSubtle: "#6B635B",
});

export const spacing = Object.freeze({
  lg: 24,
  md: 16,
  sm: 8,
  xl: 32,
  xs: 4,
  xxl: 40,
  xxs: 2,
});

export const radius = Object.freeze({
  card: 14,
  control: 10,
  pill: 999,
  sheet: 20,
  sm: 6,
});

export const touchTarget = Object.freeze({
  large: 52,
  minimum: 44,
  primary: 48,
});

/** Width at which the layout switches to the two-column tablet arrangement. */
export const tabletBreakpoint = 768;

export const states = Object.freeze({
  disabledOpacity: 0.52,
  focusBorderWidth: 3,
  pressedOpacity: 0.92,
});

export const elevation = Object.freeze({
  lg: Object.freeze({
    elevation: 6,
    shadowColor: "#132B4C",
    shadowOffset: Object.freeze({ height: 8, width: 0 }),
    shadowOpacity: 0.14,
    shadowRadius: 18,
  }),
  md: Object.freeze({
    elevation: 3,
    shadowColor: "#1C1917",
    shadowOffset: Object.freeze({ height: 4, width: 0 }),
    shadowOpacity: 0.08,
    shadowRadius: 10,
  }),
  none: Object.freeze({
    elevation: 0,
    shadowColor: "transparent",
    shadowOffset: Object.freeze({ height: 0, width: 0 }),
    shadowOpacity: 0,
    shadowRadius: 0,
  }),
  sm: Object.freeze({
    elevation: 1,
    shadowColor: "#1C1917",
    shadowOffset: Object.freeze({ height: 1, width: 0 }),
    shadowOpacity: 0.06,
    shadowRadius: 3,
  }),
});

export const typography = Object.freeze({
  body: Object.freeze({ fontSize: 16, lineHeight: 23 }),
  caption: Object.freeze({ fontSize: 14, lineHeight: 20 }),
  display: Object.freeze({ fontSize: 28, fontWeight: "700" as const, letterSpacing: -0.4, lineHeight: 34 }),
  heading: Object.freeze({ fontSize: 22, fontWeight: "700" as const, letterSpacing: -0.2, lineHeight: 28 }),
  label: Object.freeze({ fontSize: 14, fontWeight: "600" as const, lineHeight: 20 }),
  overline: Object.freeze({ fontSize: 12, fontWeight: "700" as const, letterSpacing: 0.7, lineHeight: 16 }),
  price: Object.freeze({ fontSize: 17, fontWeight: "700" as const, lineHeight: 22 }),
  subheading: Object.freeze({ fontSize: 17, fontWeight: "600" as const, lineHeight: 24 }),
  title: Object.freeze({ fontSize: 19, fontWeight: "700" as const, lineHeight: 26 }),
});
