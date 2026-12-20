/** Small stroke icons (16px grid, `currentColor`). */
import type { ReactNode } from "react";

function Icon({ children, size = 16 }: { children: ReactNode; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

export const IconPlus = () => <Icon><path d="M8 3v10M3 8h10" /></Icon>;
export const IconClose = () => <Icon><path d="M4 4l8 8M12 4l-8 8" /></Icon>;
export const IconTrash = () => (
  <Icon>
    <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" />
  </Icon>
);
export const IconArrowSwap = () => (
  <Icon>
    <path d="M3 5.5h9.5M10 3l2.5 2.5L10 8M13 10.5H3.5M6 8l-2.5 2.5L6 13" />
  </Icon>
);
export const IconUndo = () => (
  <Icon>
    <path d="M5.5 3.5L3 6l2.5 2.5M3 6h6.5a3.5 3.5 0 010 7H7" />
  </Icon>
);
export const IconRedo = () => (
  <Icon>
    <path d="M10.5 3.5L13 6l-2.5 2.5M13 6H6.5a3.5 3.5 0 000 7H9" />
  </Icon>
);
export const IconDownload = () => (
  <Icon>
    <path d="M8 2.5v8M4.5 7L8 10.5 11.5 7M3 13.5h10" />
  </Icon>
);
export const IconFolder = () => (
  <Icon>
    <path d="M2.5 4.5v8h11v-6.5H7.5L6 4.5z" />
  </Icon>
);
export const IconFile = () => (
  <Icon>
    <path d="M4 2.5h5.5L12 5v8.5H4zM9.5 2.5V5H12" />
  </Icon>
);
export const IconZoomIn = () => (
  <Icon>
    <path d="M8 4v8M4 8h8" />
  </Icon>
);
export const IconZoomOut = () => (
  <Icon>
    <path d="M4 8h8" />
  </Icon>
);
export const IconFit = () => (
  <Icon>
    <path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" />
  </Icon>
);
export const IconLayout = () => (
  <Icon>
    <rect x="5.5" y="1.75" width="5" height="3.5" rx="0.5" />
    <rect x="1.75" y="10.75" width="5" height="3.5" rx="0.5" />
    <rect x="9.25" y="10.75" width="5" height="3.5" rx="0.5" />
    <path d="M8 5.25V8M4.25 10.75V8h7.5v2.75" />
  </Icon>
);
export const IconClass = () => (
  <Icon>
    <rect x="2.5" y="2.5" width="11" height="11" rx="1" />
    <path d="M2.5 6h11M2.5 9.5h11" />
  </Icon>
);
export const IconParticipant = () => (
  <Icon>
    <rect x="3" y="2" width="10" height="5" rx="1" />
    <path d="M8 7v7" strokeDasharray="1.6 1.6" />
  </Icon>
);
export const IconActor = () => (
  <Icon>
    <circle cx="8" cy="3.5" r="2" />
    <path d="M8 5.5v4.5M4.5 7.5h7M5 14l3-4 3 4" />
  </Icon>
);
export const IconState = () => (
  <Icon>
    <rect x="2" y="4" width="12" height="8" rx="3.5" />
  </Icon>
);
export const IconTask = () => (
  <Icon>
    <rect x="2" y="3" width="7" height="3.5" rx="1" />
    <rect x="6" y="9.5" width="8" height="3.5" rx="1" />
  </Icon>
);
export const IconSection = () => (
  <Icon>
    <path d="M2 3.5h12M2 12.5h12" />
    <rect x="4.5" y="6.25" width="7" height="3.5" rx="1" />
  </Icon>
);
export const IconWeekend = () => (
  <Icon>
    <rect x="2" y="3" width="12" height="11" rx="1.5" />
    <path d="M2 6.5h12M5 1.75v2.5M11 1.75v2.5" />
    <path d="M10 8.5h2.5v3.5H10z" fill="currentColor" stroke="none" />
  </Icon>
);
export const IconNumbers = () => (
  <Icon>
    <circle cx="5" cy="8" r="3" />
    <path d="M10 6h4M10 10h4" />
  </Icon>
);
export const IconNote = () => (
  <Icon>
    <path d="M3 2.5h7l3 3v8H3zM10 2.5v3h3" />
  </Icon>
);
export const IconChevronDown = () => (
  <Icon>
    <path d="M4.5 6.5L8 10l3.5-3.5" />
  </Icon>
);
export const IconInstall = () => (
  <Icon>
    <path d="M8 2.5v7M5 6.5l3 3 3-3M3 11v2.5h10V11" />
  </Icon>
);
export const IconExternal = () => (
  <Icon>
    <path d="M9.5 2.5h4v4M13.5 2.5L7.5 8.5M11.5 9.5v4h-9v-9h4" />
  </Icon>
);

/** The app mark: a class box with a generalization arrow. */
export function AppMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect x="3" y="2.5" width="18" height="12" rx="2" fill="var(--accent)" />
      <path d="M3 7h18" stroke="var(--surface)" strokeWidth="1.4" />
      <path d="M8.5 19L12 15l3.5 4z" fill="var(--surface)" stroke="var(--ink)" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M12 19v3.5" stroke="var(--ink)" strokeWidth="1.4" />
    </svg>
  );
}
export const IconPencil = () => (
  <Icon>
    <path d="M10.5 3l2.5 2.5L6 12.5 3 13l.5-3zM9 4.5L11.5 7" />
  </Icon>
);
/** Stacked sheets: the list of saved diagrams. */
export const IconDiagrams = () => (
  <Icon>
    <path d="M5.5 2.5h7v9M3.5 4.5h7v9h-7z" />
  </Icon>
);
