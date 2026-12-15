import { useEffect, useState, type ReactNode } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from "react-native";

import {
  colors,
  elevation,
  radius,
  spacing,
  states,
  tabletBreakpoint,
  touchTarget,
  typography,
} from "./theme.js";
import { initialsForLabel } from "./ui-helpers.js";

/**
 * True when the operating system asks for reduced motion. Moving indicators
 * and modal transitions are disabled when this is active.
 */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => { if (active) setReduced(value); });
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", (value) => { setReduced(value); });
    return (): void => { active = false; subscription.remove(); };
  }, []);
  return reduced;
}

/**
 * Visible keyboard focus for pressable controls.
 *
 * `Pressable` only reports `pressed` to its style callback, and react-native-web
 * removes the browser outline, so a focused button would otherwise show nothing.
 */
export function useFocusRing(): {
  readonly focused: boolean;
  readonly handlers: { readonly onBlur: () => void; readonly onFocus: () => void };
} {
  const [focused, setFocused] = useState(false);
  return {
    focused,
    handlers: { onBlur: (): void => { setFocused(false); }, onFocus: (): void => { setFocused(true); } },
  };
}

export type TextTone = "accent" | "brand" | "danger" | "default" | "muted" | "onDark" | "onDarkMuted" | "subtle" | "success";

function toneColor(tone: TextTone): string {
  switch (tone) {
    case "accent": return colors.accent;
    case "brand": return colors.brandDark;
    case "danger": return colors.danger;
    case "muted": return colors.textMuted;
    case "onDark": return colors.headerText;
    case "onDarkMuted": return colors.headerTextMuted;
    case "subtle": return colors.textSubtle;
    case "success": return colors.success;
    default: return colors.text;
  }
}

interface TextBlockProps {
  readonly children: ReactNode;
  readonly numberOfLines?: number;
  readonly style?: StyleProp<TextStyle>;
  readonly tone?: TextTone;
}

export function Display({ children, numberOfLines, style, tone = "default" }: TextBlockProps): React.JSX.Element {
  return <Text
    accessibilityRole="header"
    {...(numberOfLines === undefined ? {} : { numberOfLines })}
    style={[styles.display, { color: toneColor(tone) }, style]}
  >
    {children}
  </Text>;
}

export function Heading({ children, numberOfLines, style, tone = "default" }: TextBlockProps): React.JSX.Element {
  return <Text
    accessibilityRole="header"
    {...(numberOfLines === undefined ? {} : { numberOfLines })}
    style={[styles.heading, { color: toneColor(tone) }, style]}
  >
    {children}
  </Text>;
}

export function Title({ children, numberOfLines, style, tone = "default" }: TextBlockProps): React.JSX.Element {
  return <Text
    accessibilityRole="header"
    {...(numberOfLines === undefined ? {} : { numberOfLines })}
    style={[styles.title, { color: toneColor(tone) }, style]}
  >
    {children}
  </Text>;
}

export function Subheading({ children, numberOfLines, style, tone = "default" }: TextBlockProps): React.JSX.Element {
  return <Text
    accessibilityRole="header"
    {...(numberOfLines === undefined ? {} : { numberOfLines })}
    style={[styles.subheading, { color: toneColor(tone) }, style]}
  >
    {children}
  </Text>;
}

export function Body({ children, numberOfLines, style, tone = "default" }: TextBlockProps): React.JSX.Element {
  return <Text
    {...(numberOfLines === undefined ? {} : { numberOfLines })}
    style={[styles.body, { color: toneColor(tone) }, style]}
  >
    {children}
  </Text>;
}

export function Label({ children, numberOfLines, style, tone = "default" }: TextBlockProps): React.JSX.Element {
  return <Text
    {...(numberOfLines === undefined ? {} : { numberOfLines })}
    style={[styles.label, { color: toneColor(tone) }, style]}
  >
    {children}
  </Text>;
}

export function Caption({ children, numberOfLines, style, tone = "muted" }: TextBlockProps): React.JSX.Element {
  return <Text
    {...(numberOfLines === undefined ? {} : { numberOfLines })}
    style={[styles.caption, { color: toneColor(tone) }, style]}
  >
    {children}
  </Text>;
}

export function Overline({ children, numberOfLines, style, tone = "muted" }: TextBlockProps): React.JSX.Element {
  return <Text
    {...(numberOfLines === undefined ? {} : { numberOfLines })}
    style={[styles.overline, { color: toneColor(tone) }, style]}
  >
    {children}
  </Text>;
}

export function PriceText({ children, style, tone = "default" }: Omit<TextBlockProps, "numberOfLines">): React.JSX.Element {
  return <Text style={[styles.price, { color: toneColor(tone) }, style]}>{children}</Text>;
}

export function BrandMark({ compact = false, onDark = false }: {
  readonly compact?: boolean;
  readonly onDark?: boolean;
}): React.JSX.Element {
  return <View style={styles.brandRow}>
    <View style={[styles.brandBadge, compact && styles.brandBadgeCompact]}>
      <Text style={[styles.brandBadgeText, compact && styles.brandBadgeTextCompact]}>sR</Text>
    </View>
    {compact ? null : <View style={styles.brandCopy}>
      <Text style={[styles.brandWordmark, onDark && styles.brandWordmarkDark]}>superRestaurant</Text>
      <Text style={[styles.brandTagline, onDark && styles.brandTaglineDark]}>PUNTO DE VENTA MÓVIL</Text>
    </View>}
  </View>;
}

export function Monogram({ label, tone = "accent" }: {
  readonly label: string;
  readonly tone?: "accent" | "brand" | "neutral" | "onDark";
}): React.JSX.Element {
  const bg = tone === "brand"
    ? colors.brandSurface
    : tone === "onDark"
      ? colors.headerSurface
      : tone === "neutral"
        ? colors.surfaceMuted
        : colors.accentSurface;
  const fg = tone === "brand"
    ? colors.brandDark
    : tone === "onDark"
      ? colors.headerText
      : tone === "neutral"
        ? colors.text
        : colors.accent;
  const border = tone === "brand"
    ? colors.brandBorder
    : tone === "onDark"
      ? colors.headerBorder
      : tone === "neutral"
        ? colors.border
        : colors.accentBorder;
  return <View style={[styles.monogram, { backgroundColor: bg, borderColor: border }]}>
    <Text style={[styles.monogramText, { color: fg }]}>{initialsForLabel(label)}</Text>
  </View>;
}

export type CardVariant = "default" | "elevated" | "outlined" | "tinted";

export function Card({ accentColor, children, padding = "md", style, variant = "default" }: {
  readonly accentColor?: string;
  readonly children: ReactNode;
  readonly padding?: "lg" | "md" | "sm";
  readonly style?: StyleProp<ViewStyle>;
  readonly variant?: CardVariant;
}): React.JSX.Element {
  return <View
    style={[
      styles.cardBase,
      variant === "elevated" && styles.cardElevated,
      variant === "tinted" && styles.cardTinted,
      variant === "outlined" && styles.cardOutlined,
      padding === "sm" && styles.cardPadSm,
      padding === "lg" && styles.cardPadLg,
      accentColor === undefined ? null : { borderLeftColor: accentColor, borderLeftWidth: 4 },
      style,
    ]}
  >
    {children}
  </View>;
}

export function Divider({ space = "sm" }: { readonly space?: "md" | "sm" }): React.JSX.Element {
  return <View style={[styles.divider, space === "md" && styles.dividerMd]} />;
}

export function SectionHeader({ badge, subtitle, title, trailing }: {
  readonly badge?: string;
  readonly subtitle?: string;
  readonly title: string;
  readonly trailing?: ReactNode;
}): React.JSX.Element {
  return <View style={styles.sectionHeader}>
    <View style={styles.sectionHeaderText}>
      <View style={styles.sectionTitleRow}>
        <Subheading>{title}</Subheading>
        {badge === undefined ? null : <Badge label={badge} tone="neutral" />}
      </View>
      {subtitle === undefined ? null : <Caption>{subtitle}</Caption>}
    </View>
    {trailing === undefined ? null : <View style={styles.sectionTrailing}>{trailing}</View>}
  </View>;
}

export type ButtonVariant = "accent" | "danger" | "dangerOutline" | "ghost" | "onDark" | "primary" | "secondary";
export type ButtonSize = "lg" | "md" | "sm";

export interface ButtonProps {
  readonly accessibilityHint?: string;
  readonly accessibilityLabel?: string;
  readonly busy?: boolean;
  readonly disabled?: boolean;
  readonly fullWidth?: boolean;
  readonly label: string;
  readonly onPress: () => void;
  readonly size?: ButtonSize;
  readonly style?: StyleProp<ViewStyle>;
  readonly tone?: ButtonVariant;
  readonly variant?: ButtonVariant;
}

export function Button({
  accessibilityHint,
  accessibilityLabel,
  busy = false,
  disabled = false,
  fullWidth = false,
  label,
  onPress,
  size = "md",
  style,
  tone,
  variant,
}: ButtonProps): React.JSX.Element {
  const resolved = variant ?? tone ?? "primary";
  const inactive = disabled || busy;
  const focus = useFocusRing();
  const reduced = useReducedMotion();

  const spinnerColor = resolved === "primary" || resolved === "accent" || resolved === "danger" || resolved === "onDark"
    ? colors.brandText
    : resolved === "dangerOutline"
      ? colors.danger
      : colors.accent;

  return <Pressable
    accessibilityLabel={accessibilityLabel ?? label}
    accessibilityRole="button"
    accessibilityState={{ busy, disabled: inactive }}
    {...(accessibilityHint === undefined ? {} : { accessibilityHint })}
    disabled={inactive}
    onPress={onPress}
    {...focus.handlers}
    style={(pressState) => [
      styles.button,
      size === "sm" ? styles.buttonSm : size === "lg" ? styles.buttonLg : styles.buttonMd,
      fullWidth && styles.buttonFullWidth,
      resolved === "primary" && styles.buttonPrimary,
      resolved === "accent" && styles.buttonAccent,
      resolved === "secondary" && styles.buttonSecondary,
      resolved === "ghost" && styles.buttonGhost,
      resolved === "danger" && styles.buttonDanger,
      resolved === "dangerOutline" && styles.buttonDangerOutline,
      resolved === "onDark" && styles.buttonOnDark,
      pressState.pressed && !inactive && (
        resolved === "primary"
          ? styles.buttonPrimaryPressed
          : resolved === "accent"
            ? styles.buttonAccentPressed
            : resolved === "danger"
              ? styles.buttonDangerPressed
              : resolved === "onDark"
                ? styles.buttonOnDarkPressed
                : styles.buttonLightPressed
      ),
      inactive && styles.buttonInactive,
      focus.focused && (resolved === "onDark" ? styles.focusRingDark : styles.focusRingLight),
      style,
    ]}
  >
    {busy && !reduced ? <ActivityIndicator color={spinnerColor} size="small" /> : null}
    <Text
      style={[
        styles.buttonLabel,
        size === "sm" && styles.buttonLabelSm,
        resolved === "primary" && styles.buttonLabelBrand,
        resolved === "accent" && styles.buttonLabelBrand,
        resolved === "danger" && styles.buttonLabelBrand,
        resolved === "onDark" && styles.buttonLabelBrand,
        resolved === "secondary" && styles.buttonLabelSecondary,
        resolved === "ghost" && styles.buttonLabelSecondary,
        resolved === "dangerOutline" && styles.buttonLabelDanger,
      ]}
    >
      {label}
    </Text>
  </Pressable>;
}

/** Backward-compatible alias used across existing screens. */
export function ActionButton(props: ButtonProps): React.JSX.Element {
  return <Button {...props} />;
}

export function IconButton({
  accessibilityHint,
  accessibilityLabel,
  disabled = false,
  onPress,
  size = "minimum",
  symbol,
  tone = "surface",
}: {
  readonly accessibilityHint?: string;
  readonly accessibilityLabel: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
  readonly size?: "minimum" | "primary";
  readonly symbol: string;
  readonly tone?: "danger" | "onDark" | "subtle" | "surface";
}): React.JSX.Element {
  const focus = useFocusRing();
  const boxSize = size === "primary" ? touchTarget.primary : touchTarget.minimum;
  return <Pressable
    accessibilityLabel={accessibilityLabel}
    accessibilityRole="button"
    accessibilityState={{ disabled }}
    {...(accessibilityHint === undefined ? {} : { accessibilityHint })}
    disabled={disabled}
    onPress={onPress}
    {...focus.handlers}
    style={(pressState) => [
      styles.iconButton,
      { minHeight: boxSize, minWidth: boxSize },
      tone === "surface" && styles.iconButtonSurface,
      tone === "subtle" && styles.iconButtonSubtle,
      tone === "onDark" && styles.iconButtonOnDark,
      tone === "danger" && styles.iconButtonDanger,
      pressState.pressed && !disabled && (tone === "onDark" ? styles.buttonOnDarkPressed : styles.buttonLightPressed),
      disabled && styles.buttonInactive,
      focus.focused && (tone === "onDark" ? styles.focusRingDark : styles.focusRingLight),
    ]}
  >
    <Text
      style={[
        styles.iconButtonSymbol,
        tone === "onDark" && styles.iconButtonSymbolOnDark,
        tone === "danger" && styles.iconButtonSymbolDanger,
      ]}
    >
      {symbol}
    </Text>
  </Pressable>;
}

export type BadgeTone = "accent" | "brand" | "danger" | "info" | "neutral" | "onDark" | "success" | "warning";

export function Badge({ dot = false, label, tone = "neutral" }: {
  readonly dot?: boolean;
  readonly label: string;
  readonly tone?: BadgeTone;
}): React.JSX.Element {
  const palette = BADGE_TONES[tone];
  return <View style={[styles.badge, { backgroundColor: palette.bg, borderColor: palette.border }]}>
    {dot ? <View style={[styles.badgeDot, { backgroundColor: palette.fg }]} /> : null}
    <Text numberOfLines={1} style={[styles.badgeText, { color: palette.fg }]}>{label}</Text>
  </View>;
}

const BADGE_TONES: Readonly<Record<BadgeTone, { readonly bg: string; readonly border: string; readonly fg: string }>> =
  Object.freeze({
    accent: { bg: colors.accentSurface, border: colors.accentBorder, fg: colors.accent },
    brand: { bg: colors.brandSurface, border: colors.brandBorder, fg: colors.brandDark },
    danger: { bg: colors.dangerSurface, border: colors.dangerBorder, fg: colors.danger },
    info: { bg: colors.infoSurface, border: colors.infoBorder, fg: colors.info },
    neutral: { bg: colors.surfaceMuted, border: colors.border, fg: colors.textMuted },
    onDark: { bg: colors.headerSurface, border: colors.headerBorder, fg: colors.headerText },
    success: { bg: colors.successSurface, border: colors.successBorder, fg: colors.success },
    warning: { bg: colors.warningSurface, border: colors.warningBorder, fg: colors.warning },
  });

export function Chip({
  count,
  disabled = false,
  displayLabel,
  label,
  onPress,
  role = "tab",
  selected,
}: {
  readonly count?: number;
  readonly disabled?: boolean;
  readonly displayLabel?: string;
  readonly label: string;
  readonly onPress: () => void;
  readonly role?: "button" | "checkbox" | "radio" | "tab";
  readonly selected: boolean;
}): React.JSX.Element {
  const focus = useFocusRing();
  const stateProp = role === "tab"
    ? { disabled, selected }
    : role === "button"
      ? { disabled, selected }
      : { checked: selected, disabled };
  const ariaCheckedProp = role === "checkbox" || role === "radio" ? { "aria-checked": selected } : {};
  const visible = displayLabel ?? label;

  return <Pressable
    accessibilityLabel={label}
    accessibilityRole={role}
    accessibilityState={stateProp}
    {...ariaCheckedProp}
    disabled={disabled}
    onPress={onPress}
    {...focus.handlers}
    style={(pressState) => [
      styles.chip,
      selected && styles.chipSelected,
      disabled && styles.buttonInactive,
      pressState.pressed && !disabled && !selected && styles.buttonLightPressed,
      focus.focused && styles.focusRingLight,
    ]}
  >
    <Text style={[styles.chipLabel, selected && styles.chipLabelSelected]}>{visible}</Text>
    {count === undefined ? null : <View style={[styles.chipCount, selected && styles.chipCountSelected]}>
      <Text style={[styles.chipCountText, selected && styles.chipCountTextSelected]}>{count}</Text>
    </View>}
  </Pressable>;
}

export interface SegmentedOption<T extends string> {
  readonly count?: number;
  readonly label: string;
  readonly value: T;
}

export function SegmentedControl<T extends string>({
  accessibilityLabel,
  onChange,
  options,
  role = "tablist",
  value,
}: {
  readonly accessibilityLabel?: string;
  readonly onChange: (next: T) => void;
  readonly options: readonly SegmentedOption<T>[];
  readonly role?: "radiogroup" | "tablist";
  readonly value: T;
}): React.JSX.Element {
  return <View
    {...(accessibilityLabel === undefined ? {} : { accessibilityLabel })}
    accessibilityRole={role}
    style={styles.segmentedTrack}
  >
    {options.map((option) => <SegmentedItem
      key={option.value}
      itemRole={role === "tablist" ? "tab" : "radio"}
      onPress={() => { onChange(option.value); }}
      option={option}
      selected={option.value === value}
    />)}
  </View>;
}

function SegmentedItem<T extends string>({ itemRole, onPress, option, selected }: {
  readonly itemRole: "radio" | "tab";
  readonly onPress: () => void;
  readonly option: SegmentedOption<T>;
  readonly selected: boolean;
}): React.JSX.Element {
  const focus = useFocusRing();
  return <Pressable
    accessibilityLabel={option.label}
    accessibilityRole={itemRole}
    accessibilityState={itemRole === "tab" ? { selected } : { checked: selected }}
    {...(itemRole === "radio" ? { "aria-checked": selected } : {})}
    onPress={onPress}
    {...focus.handlers}
    style={(pressState) => [
      styles.segmentedItem,
      selected && styles.segmentedItemSelected,
      pressState.pressed && !selected && styles.buttonLightPressed,
      focus.focused && styles.focusRingLight,
    ]}
  >
    <Text style={[styles.segmentedLabel, selected && styles.segmentedLabelSelected]}>{option.label}</Text>
    {option.count === undefined ? null : <View style={[styles.segmentedCount, selected && styles.segmentedCountSelected]}>
      <Text style={[styles.segmentedCountText, selected && styles.segmentedCountTextSelected]}>{option.count}</Text>
    </View>}
  </Pressable>;
}

export type BannerTone = "error" | "info" | "success" | "warning";

export function Banner({ action, compact = false, message, title, tone }: {
  readonly action?: { readonly label: string; readonly onPress: () => void };
  readonly compact?: boolean;
  readonly message: string;
  readonly title?: string;
  readonly tone: BannerTone;
}): React.JSX.Element {
  const palette = BANNER_TONES[tone];
  return <View
    accessibilityLiveRegion="polite"
    accessibilityRole="alert"
    style={[
      styles.banner,
      compact && styles.bannerCompact,
      { backgroundColor: palette.bg, borderColor: palette.border, borderLeftColor: palette.accent },
    ]}
  >
    <View style={styles.bannerCopy}>
      {title === undefined ? null : <Text style={[styles.bannerTitle, { color: palette.fg }]}>{title}</Text>}
      <Text style={[compact ? styles.bannerCompactText : styles.bannerBody, { color: palette.fg }]}>{message}</Text>
    </View>
    {action === undefined ? null : <View style={styles.bannerAction}>
      <Button label={action.label} onPress={action.onPress} size="sm" variant="secondary" />
    </View>}
  </View>;
}

const BANNER_TONES: Readonly<Record<BannerTone, {
  readonly accent: string;
  readonly bg: string;
  readonly border: string;
  readonly fg: string;
}>> = Object.freeze({
  error: { accent: colors.danger, bg: colors.dangerSurface, border: colors.dangerBorder, fg: colors.danger },
  info: { accent: colors.info, bg: colors.infoSurface, border: colors.infoBorder, fg: colors.info },
  success: { accent: colors.success, bg: colors.successSurface, border: colors.successBorder, fg: colors.success },
  warning: { accent: colors.warning, bg: colors.warningSurface, border: colors.warningBorder, fg: colors.warning },
});

export function SkeletonBlock({ lines = 3 }: { readonly lines?: number }): React.JSX.Element {
  const widths = ["52%", "92%", "74%", "84%"] as const;
  return <View accessibilityElementsHidden style={styles.skeletonGroup}>
    {Array.from({ length: lines }, (_, index) => (
      <View
        key={index}
        style={[
          styles.skeletonLine,
          index === 0 && styles.skeletonLineTitle,
          { width: widths[index % widths.length] },
        ]}
      />
    ))}
  </View>;
}

export function LoadingBlock({ compact = false, label }: {
  readonly compact?: boolean;
  readonly label: string;
}): React.JSX.Element {
  const reduced = useReducedMotion();
  return <View
    accessibilityLabel={label}
    accessibilityRole="progressbar"
    style={[styles.loadingBlock, compact && styles.loadingBlockCompact]}
  >
    <View style={styles.loadingRow}>
      {reduced ? <View style={styles.loadingDot} /> : <ActivityIndicator color={colors.brand} size={compact ? "small" : "large"} />}
      <Text style={styles.loadingLabel}>{label}</Text>
    </View>
    {compact ? null : <SkeletonBlock lines={2} />}
  </View>;
}

export function EmptyState({
  action,
  description,
  secondaryAction,
  title,
  tone = "neutral",
}: {
  readonly action?: { readonly label: string; readonly onPress: () => void };
  readonly description: string;
  readonly secondaryAction?: { readonly label: string; readonly onPress: () => void };
  readonly title: string;
  readonly tone?: "error" | "info" | "neutral";
}): React.JSX.Element {
  const emblemBg = tone === "error"
    ? colors.dangerSurface
    : tone === "info"
      ? colors.infoSurface
      : colors.surfaceMuted;
  const emblemFg = tone === "error"
    ? colors.danger
    : tone === "info"
      ? colors.info
      : colors.textMuted;
  const emblemSymbol = tone === "error" ? "!" : tone === "info" ? "i" : "—";

  return <View style={[styles.stateBlock, tone === "error" && styles.stateBlockError]}>
    <View style={[styles.stateEmblem, { backgroundColor: emblemBg }]}>
      <Text style={[styles.stateEmblemText, { color: emblemFg }]}>{emblemSymbol}</Text>
    </View>
    <Subheading>{title}</Subheading>
    <Body tone="muted">{description}</Body>
    {action === undefined && secondaryAction === undefined ? null : <View style={styles.stateActions}>
      {action === undefined ? null : <Button label={action.label} onPress={action.onPress} size="sm" variant="secondary" />}
      {secondaryAction === undefined ? null : <Button label={secondaryAction.label} onPress={secondaryAction.onPress} size="sm" variant="ghost" />}
    </View>}
  </View>;
}

/** Backward-compatible alias for EmptyState. */
export function StateBlock(props: {
  readonly action?: { readonly label: string; readonly onPress: () => void };
  readonly description: string;
  readonly title: string;
  readonly tone?: "error" | "info" | "neutral";
}): React.JSX.Element {
  return <EmptyState {...props} />;
}

export function Field({
  errorText,
  helperText,
  label,
  onBlur,
  onFocus,
  required = false,
  ...input
}: {
  readonly errorText?: string;
  readonly helperText?: string;
  readonly label: string;
  readonly required?: boolean;
} & TextInputProps): React.JSX.Element {
  const [focused, setFocused] = useState(false);
  const labelId = `label-${label}`;
  const hasError = errorText !== undefined && errorText.trim().length > 0;
  return <View style={styles.field}>
    <View style={styles.fieldLabelRow}>
      <Text nativeID={labelId} style={styles.fieldLabel}>{label}</Text>
      {required ? <Text style={styles.fieldRequired}>Requerido</Text> : null}
    </View>
    <TextInput
      accessibilityLabel={label}
      accessibilityLabelledBy={labelId}
      onBlur={(event) => { setFocused(false); onBlur?.(event); }}
      onFocus={(event) => { setFocused(true); onFocus?.(event); }}
      placeholderTextColor={colors.textSubtle}
      style={[
        styles.input,
        focused && styles.inputFocused,
        hasError && styles.inputError,
        input.editable === false && styles.inputDisabled,
      ]}
      {...input}
    />
    {hasError
      ? <Text accessibilityLiveRegion="polite" style={styles.fieldError}>{errorText}</Text>
      : helperText === undefined
        ? null
        : <Text style={styles.fieldHelper}>{helperText}</Text>}
  </View>;
}

export function AppBar({
  badge,
  eyebrow,
  leading,
  subtitle,
  title,
  tone = "dark",
  trailing,
}: {
  readonly badge?: string;
  readonly eyebrow?: string;
  readonly leading?: ReactNode;
  readonly subtitle?: string;
  readonly title: string;
  readonly tone?: "dark" | "light";
  readonly trailing?: ReactNode;
}): React.JSX.Element {
  const dark = tone === "dark";
  return <View style={[styles.appBar, dark ? styles.appBarDark : styles.appBarLight]}>
    {leading === undefined ? null : <View style={styles.appBarSlot}>{leading}</View>}
    <View style={styles.appBarBody}>
      {eyebrow === undefined ? null : <Text numberOfLines={1} style={[styles.appBarEyebrow, dark && styles.appBarEyebrowDark]}>
        {eyebrow}
      </Text>}
      <View style={styles.appBarTitleRow}>
        <Text accessibilityRole="header" numberOfLines={1} style={[styles.appBarTitle, dark && styles.appBarTitleDark]}>
          {title}
        </Text>
        {badge === undefined ? null : <Badge label={badge} tone={dark ? "onDark" : "accent"} />}
      </View>
      {subtitle === undefined ? null : <Text numberOfLines={1} style={[styles.appBarSubtitle, dark && styles.appBarSubtitleDark]}>
        {subtitle}
      </Text>}
    </View>
    {trailing === undefined ? null : <View style={styles.appBarTrailing}>{trailing}</View>}
  </View>;
}

export function SheetModal({
  children,
  onClose,
  subtitle,
  title,
  visible,
}: {
  readonly children: ReactNode;
  readonly onClose: () => void;
  readonly subtitle?: string;
  readonly title: string;
  readonly visible: boolean;
}): React.JSX.Element | null {
  const reduced = useReducedMotion();
  const { width } = useWindowDimensions();
  const wide = width >= tabletBreakpoint;

  useEffect(() => {
    if (!visible || Platform.OS !== "web" || typeof window === "undefined") return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return (): void => { window.removeEventListener("keydown", onKeyDown); };
  }, [onClose, visible]);

  if (!visible) return null;

  return <Modal
    accessibilityViewIsModal
    animationType={reduced ? "none" : "fade"}
    onRequestClose={onClose}
    transparent
    visible={visible}
  >
    <View style={[styles.sheetOverlay, wide && styles.sheetOverlayCenter]}>
      <Pressable
        accessibilityLabel="Cerrar menú"
        accessibilityRole="button"
        onPress={onClose}
        style={styles.sheetScrim}
      />
      <View accessibilityRole="none" style={[styles.sheetContainer, wide && styles.sheetContainerWide]}>
        {wide ? null : <View style={styles.sheetHandle} />}
        <View style={styles.sheetHeader}>
          <View style={styles.sheetHeaderText}>
            <Title>{title}</Title>
            {subtitle === undefined ? null : <Caption>{subtitle}</Caption>}
          </View>
          <IconButton accessibilityLabel="Cerrar" onPress={onClose} symbol="✕" tone="subtle" />
        </View>
        <View style={styles.sheetBody}>{children}</View>
      </View>
    </View>
  </Modal>;
}

/**
 * Integer stepper. Typing is not offered, so a non-integer cannot be entered.
 * Reports a relative step so rapid taps never lose increments.
 */
export function Stepper({
  decreaseHint,
  disableIncrease = false,
  increaseHint,
  label,
  max,
  min,
  onStep,
  value,
}: {
  readonly decreaseHint: string;
  readonly disableIncrease?: boolean;
  readonly increaseHint: string;
  readonly label: string;
  readonly max: number;
  readonly min: number;
  readonly onStep: (delta: number) => void;
  readonly value: number;
}): React.JSX.Element {
  const canDecrease = value > min;
  const canIncrease = !disableIncrease && value < max;
  return <View style={styles.stepper}>
    <StepperButton
      disabled={!canDecrease}
      hint={decreaseHint}
      label={`Disminuir ${label}`}
      onPress={() => { onStep(-1); }}
      symbol="−"
    />
    <View style={styles.stepperValueBox}>
      <Text accessibilityLabel={`${label}: ${value}`} style={styles.stepperValue}>{value}</Text>
    </View>
    <StepperButton
      disabled={!canIncrease}
      hint={increaseHint}
      label={`Aumentar ${label}`}
      onPress={() => { onStep(1); }}
      symbol="+"
    />
  </View>;
}

function StepperButton({ disabled, hint, label, onPress, symbol }: {
  readonly disabled: boolean;
  readonly hint: string;
  readonly label: string;
  readonly onPress: () => void;
  readonly symbol: string;
}): React.JSX.Element {
  const focus = useFocusRing();
  return <Pressable
    accessibilityHint={hint}
    accessibilityLabel={label}
    accessibilityRole="button"
    accessibilityState={{ disabled }}
    disabled={disabled}
    onPress={onPress}
    {...focus.handlers}
    style={(pressState) => [
      styles.stepperButton,
      pressState.pressed && !disabled && styles.buttonLightPressed,
      disabled && styles.buttonInactive,
      focus.focused && styles.focusRingLight,
    ]}
  >
    <Text style={styles.stepperSymbol}>{symbol}</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  appBar: {
    alignItems: "center",
    flexDirection: "row",
    gap: spacing.sm,
    justifyContent: "space-between",
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
  },
  appBarBody: { flexGrow: 1, flexShrink: 1, gap: spacing.xxs, minWidth: 0 },
  appBarDark: {
    backgroundColor: colors.headerBg,
    borderBottomColor: colors.headerBorder,
    borderBottomWidth: 1,
  },
  appBarEyebrow: { color: colors.textMuted, ...typography.overline },
  appBarEyebrowDark: { color: colors.headerTextMuted },
  appBarLight: {
    backgroundColor: colors.surface,
    borderBottomColor: colors.border,
    borderBottomWidth: 1,
  },
  appBarSlot: { flexShrink: 0 },
  appBarSubtitle: { color: colors.textMuted, ...typography.caption },
  appBarSubtitleDark: { color: colors.headerTextMuted },
  appBarTitle: { color: colors.text, flexShrink: 1, ...typography.title },
  appBarTitleDark: { color: colors.headerText },
  appBarTitleRow: { alignItems: "center", flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  appBarTrailing: { alignItems: "center", flexDirection: "row", flexShrink: 0, gap: spacing.xs },
  badge: {
    alignItems: "center",
    alignSelf: "flex-start",
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: "row",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  badgeDot: { borderRadius: radius.pill, height: 7, width: 7 },
  badgeText: { fontSize: 12, fontWeight: "700", lineHeight: 16 },
  banner: {
    alignItems: "center",
    borderLeftWidth: 4,
    borderRadius: radius.control,
    borderWidth: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
    justifyContent: "space-between",
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 4,
  },
  bannerAction: { flexShrink: 0 },
  bannerBody: { ...typography.body },
  bannerCompact: { paddingHorizontal: spacing.sm + 4, paddingVertical: spacing.sm },
  bannerCompactText: { ...typography.caption },
  bannerCopy: { flexGrow: 1, flexShrink: 1, gap: spacing.xxs, minWidth: 0 },
  bannerTitle: { ...typography.label, fontWeight: "700" },
  body: { ...typography.body },
  brandBadge: {
    alignItems: "center",
    backgroundColor: colors.brand,
    borderRadius: radius.control,
    height: 44,
    justifyContent: "center",
    width: 44,
  },
  brandBadgeCompact: { borderRadius: radius.sm + 2, height: 36, width: 36 },
  brandBadgeText: { color: colors.brandText, fontSize: 18, fontWeight: "800", letterSpacing: -0.5 },
  brandBadgeTextCompact: { fontSize: 15 },
  brandCopy: { gap: 1 },
  brandRow: { alignItems: "center", flexDirection: "row", gap: spacing.sm + 2 },
  brandTagline: { color: colors.textMuted, ...typography.overline },
  brandTaglineDark: { color: colors.headerTextMuted },
  brandWordmark: { color: colors.text, fontSize: 18, fontWeight: "700", letterSpacing: -0.3, lineHeight: 22 },
  brandWordmarkDark: { color: colors.headerText },
  button: {
    alignItems: "center",
    borderRadius: radius.control,
    borderWidth: 1,
    flexDirection: "row",
    gap: spacing.sm,
    justifyContent: "center",
  },
  buttonAccent: { backgroundColor: colors.accent, borderColor: colors.accent, ...elevation.sm },
  buttonAccentPressed: { backgroundColor: colors.accentPressed, borderColor: colors.accentPressed },
  buttonDanger: { backgroundColor: colors.danger, borderColor: colors.danger, ...elevation.sm },
  buttonDangerOutline: { backgroundColor: colors.dangerSurface, borderColor: colors.danger },
  buttonDangerPressed: { backgroundColor: colors.dangerPressed, borderColor: colors.dangerPressed },
  buttonFullWidth: { width: "100%" },
  buttonGhost: { backgroundColor: "transparent", borderColor: "transparent" },
  buttonInactive: { opacity: states.disabledOpacity },
  buttonLabel: { fontWeight: "700", ...typography.body },
  buttonLabelBrand: { color: colors.brandText },
  buttonLabelDanger: { color: colors.danger },
  buttonLabelSecondary: { color: colors.accent },
  buttonLabelSm: { ...typography.label },
  buttonLg: { minHeight: touchTarget.large, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm + 4 },
  buttonLightPressed: { backgroundColor: colors.surfacePressed },
  buttonMd: { minHeight: touchTarget.primary, paddingHorizontal: spacing.md + 4, paddingVertical: spacing.sm + 2 },
  buttonOnDark: { backgroundColor: colors.headerSurface, borderColor: colors.headerBorder },
  buttonOnDarkPressed: { backgroundColor: colors.headerSurfacePressed },
  buttonPrimary: { backgroundColor: colors.brand, borderColor: colors.brand, ...elevation.sm },
  buttonPrimaryPressed: { backgroundColor: colors.brandPressed, borderColor: colors.brandPressed },
  buttonSecondary: { backgroundColor: colors.surface, borderColor: colors.accent },
  buttonSm: { minHeight: touchTarget.minimum, paddingHorizontal: spacing.md, paddingVertical: spacing.xs + 2 },
  caption: { ...typography.caption },
  cardBase: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.card,
    borderWidth: 1,
    gap: spacing.sm,
    padding: spacing.md,
    ...elevation.sm,
  },
  cardElevated: { ...elevation.md },
  cardOutlined: { backgroundColor: colors.surface, ...elevation.none },
  cardPadLg: { padding: spacing.lg },
  cardPadSm: { padding: spacing.sm + 4 },
  cardTinted: { backgroundColor: colors.surfaceMuted, borderColor: colors.border, ...elevation.none },
  chip: {
    alignItems: "center",
    backgroundColor: colors.surface,
    borderColor: colors.borderStrong,
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: "row",
    gap: spacing.xs + 2,
    justifyContent: "center",
    minHeight: touchTarget.minimum,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
  },
  chipCount: {
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.pill,
    minWidth: 22,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  chipCountSelected: { backgroundColor: "rgba(255,255,255,0.22)" },
  chipCountText: { color: colors.textMuted, fontSize: 12, fontWeight: "700", textAlign: "center" },
  chipCountTextSelected: { color: colors.accentText },
  chipLabel: { ...typography.label, color: colors.text },
  chipLabelSelected: { color: colors.accentText },
  chipSelected: { backgroundColor: colors.accent, borderColor: colors.accent },
  display: { ...typography.display },
  divider: { backgroundColor: colors.border, height: 1, marginVertical: spacing.xs, width: "100%" },
  dividerMd: { marginVertical: spacing.sm },
  field: { gap: spacing.xs + 2 },
  fieldError: { color: colors.danger, fontWeight: "600", ...typography.caption },
  fieldHelper: { color: colors.textMuted, ...typography.caption },
  fieldLabel: { color: colors.text, ...typography.label },
  fieldLabelRow: { alignItems: "center", flexDirection: "row", justifyContent: "space-between" },
  fieldRequired: { color: colors.brandDark, ...typography.overline },
  focusRingDark: { borderColor: colors.focusOnDark, borderWidth: states.focusBorderWidth },
  focusRingLight: { borderColor: colors.focus, borderWidth: states.focusBorderWidth },
  heading: { ...typography.heading },
  iconButton: {
    alignItems: "center",
    borderRadius: radius.control,
    borderWidth: 1,
    justifyContent: "center",
  },
  iconButtonDanger: { backgroundColor: colors.dangerSurface, borderColor: colors.dangerBorder },
  iconButtonOnDark: { backgroundColor: colors.headerSurface, borderColor: colors.headerBorder },
  iconButtonSubtle: { backgroundColor: colors.surfaceMuted, borderColor: colors.border },
  iconButtonSurface: { backgroundColor: colors.surface, borderColor: colors.borderStrong },
  iconButtonSymbol: { color: colors.text, fontSize: 18, fontWeight: "700", lineHeight: 20 },
  iconButtonSymbolDanger: { color: colors.danger },
  iconButtonSymbolOnDark: { color: colors.headerText },
  input: {
    backgroundColor: colors.surface,
    borderColor: colors.borderStrong,
    borderRadius: radius.control,
    borderWidth: 1,
    color: colors.text,
    minHeight: touchTarget.primary,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    ...typography.body,
  },
  inputDisabled: { backgroundColor: colors.disabledSurface, color: colors.textMuted },
  inputError: { borderColor: colors.danger, borderWidth: 2 },
  inputFocused: { borderColor: colors.focus, borderWidth: 2 },
  label: { ...typography.label },
  loadingBlock: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.card,
    borderWidth: 1,
    gap: spacing.md,
    padding: spacing.lg,
    ...elevation.sm,
  },
  loadingBlockCompact: { gap: spacing.sm, padding: spacing.md },
  loadingDot: { backgroundColor: colors.brand, borderRadius: radius.pill, height: 10, width: 10 },
  loadingLabel: { color: colors.text, flexShrink: 1, fontWeight: "600", ...typography.body },
  loadingRow: { alignItems: "center", flexDirection: "row", gap: spacing.sm + 4 },
  monogram: {
    alignItems: "center",
    borderRadius: radius.control,
    borderWidth: 1,
    height: 40,
    justifyContent: "center",
    width: 40,
  },
  monogramText: { fontSize: 14, fontWeight: "700", letterSpacing: 0.4 },
  overline: { ...typography.overline },
  price: { ...typography.price },
  sectionHeader: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
    justifyContent: "space-between",
  },
  sectionHeaderText: { flexGrow: 1, flexShrink: 1, gap: 2, minWidth: 0 },
  sectionTitleRow: { alignItems: "center", flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  sectionTrailing: { flexShrink: 0 },
  segmentedCount: {
    backgroundColor: colors.border,
    borderRadius: radius.pill,
    minWidth: 22,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  segmentedCountSelected: { backgroundColor: colors.accentSurface },
  segmentedCountText: { color: colors.textMuted, fontSize: 12, fontWeight: "700", textAlign: "center" },
  segmentedCountTextSelected: { color: colors.accent },
  segmentedItem: {
    alignItems: "center",
    borderColor: "transparent",
    borderRadius: radius.control - 2,
    borderWidth: 1,
    flexBasis: 0,
    flexDirection: "row",
    flexGrow: 1,
    gap: spacing.xs + 2,
    justifyContent: "center",
    minHeight: touchTarget.minimum,
    paddingHorizontal: spacing.sm + 4,
    paddingVertical: spacing.xs + 2,
  },
  segmentedItemSelected: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    ...elevation.sm,
  },
  segmentedLabel: { ...typography.label, color: colors.textMuted },
  segmentedLabelSelected: { color: colors.accent, fontWeight: "700" },
  segmentedTrack: {
    backgroundColor: colors.surfaceMuted,
    borderColor: colors.border,
    borderRadius: radius.control,
    borderWidth: 1,
    flexDirection: "row",
    gap: spacing.xs,
    padding: spacing.xs,
  },
  sheetBody: { gap: spacing.sm },
  sheetContainer: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    gap: spacing.md,
    maxHeight: "85%",
    padding: spacing.lg,
    width: "100%",
    ...elevation.lg,
  },
  sheetContainerWide: {
    borderRadius: radius.sheet,
    maxWidth: 460,
  },
  sheetHandle: {
    alignSelf: "center",
    backgroundColor: colors.border,
    borderRadius: radius.pill,
    height: 4,
    marginBottom: spacing.xs,
    width: 44,
  },
  sheetHeader: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: spacing.md,
    justifyContent: "space-between",
  },
  sheetHeaderText: { flexGrow: 1, flexShrink: 1, gap: spacing.xxs, minWidth: 0 },
  sheetOverlay: {
    backgroundColor: colors.scrim,
    flex: 1,
    justifyContent: "flex-end",
  },
  sheetOverlayCenter: {
    alignItems: "center",
    justifyContent: "center",
    padding: spacing.lg,
  },
  sheetScrim: { bottom: 0, left: 0, position: "absolute", right: 0, top: 0 },
  skeletonGroup: { gap: spacing.sm },
  skeletonLine: { backgroundColor: colors.surfaceMuted, borderRadius: radius.sm, height: 12 },
  skeletonLineTitle: { height: 16 },
  stateActions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.xs },
  stateBlock: {
    alignItems: "flex-start",
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.card,
    borderWidth: 1,
    gap: spacing.sm,
    padding: spacing.lg,
    ...elevation.sm,
  },
  stateBlockError: { borderColor: colors.dangerBorder },
  stateEmblem: {
    alignItems: "center",
    borderRadius: radius.pill,
    height: 36,
    justifyContent: "center",
    width: 36,
  },
  stateEmblemText: { fontSize: 16, fontWeight: "800" },
  stepper: { alignItems: "center", flexDirection: "row", gap: spacing.xs + 2 },
  stepperButton: {
    alignItems: "center",
    backgroundColor: colors.surface,
    borderColor: colors.accent,
    borderRadius: radius.control,
    borderWidth: 1,
    justifyContent: "center",
    minHeight: touchTarget.primary,
    minWidth: touchTarget.primary,
  },
  stepperSymbol: { color: colors.accent, fontSize: 20, fontWeight: "700", lineHeight: 22 },
  stepperValue: { color: colors.text, fontWeight: "700", textAlign: "center", ...typography.body },
  stepperValueBox: {
    alignItems: "center",
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.sm + 2,
    justifyContent: "center",
    minHeight: touchTarget.minimum,
    minWidth: 40,
    paddingHorizontal: spacing.xs,
  },
  subheading: { ...typography.subheading },
  title: { ...typography.title },
});
