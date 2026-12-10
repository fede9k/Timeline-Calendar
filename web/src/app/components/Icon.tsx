import type { ReactNode } from "react";

export type IconName =
  | "timeline-brand"
  | "chevron-left"
  | "chevron-right"
  | "chevron-up"
  | "chevron-down"
  | "search"
  | "upload"
  | "download"
  | "plus"
  | "minus"
  | "cursor"
  | "scissors"
  | "hand"
  | "magnet"
  | "undo"
  | "redo"
  | "check"
  | "close"
  | "eye"
  | "calendar"
  | "clock"
  | "repeat"
  | "pin"
  | "users"
  | "notes"
  | "copy"
  | "trash"
  | "command";

export interface IconProps {
  readonly name: IconName;
  readonly size?: 12 | 14 | 16;
  readonly className?: string;
}

const GLYPHS: Readonly<Record<IconName, ReactNode>> = {
  "timeline-brand": (
    <>
      <path d="M2.5 4.5h5M9.5 4.5h4" />
      <path d="M2.5 8h8.5M12.5 8h1" />
      <path d="M4.5 11.5h9" />
      <path d="M7.5 2.5v11" />
    </>
  ),
  "chevron-left": <path d="M10 3.5L5.5 8 10 12.5" />,
  "chevron-right": <path d="M6 3.5L10.5 8 6 12.5" />,
  "chevron-up": <path d="M4 10l4-4 4 4" />,
  "chevron-down": <path d="M4 6l4 4 4-4" />,
  search: (
    <>
      <circle cx="7.2" cy="7.2" r="4.4" />
      <path d="M10.5 10.5L13.5 13.5" />
    </>
  ),
  upload: (
    <>
      <path d="M8 10.5V3" />
      <path d="M5 5.8L8 2.8l3 3" />
      <path d="M3 11.5v1.5a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-1.5" />
    </>
  ),
  download: (
    <>
      <path d="M8 2.8v7.7" />
      <path d="M5 7.7l3 3 3-3" />
      <path d="M3 11.5v1.5a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-1.5" />
    </>
  ),
  plus: <path d="M8 3.2v9.6M3.2 8h9.6" />,
  minus: <path d="M3.5 8h9" />,
  cursor: <path d="M4.2 2.5l8 5.9-3.9.7 2 4.3-1.8.8-2-4.3-2.3 2.5z" />,
  scissors: (
    <>
      <circle cx="4.3" cy="4.6" r="1.9" />
      <circle cx="4.3" cy="11.4" r="1.9" />
      <path d="M5.9 5.7L13.2 11.8M5.9 10.3L13.2 4.2" />
    </>
  ),
  hand: (
    <>
      <path d="M6.2 7.5V3.6a1 1 0 0 1 2 0v3.4" />
      <path d="M8.2 6.8V3.1a1 1 0 0 1 2 0v3.9" />
      <path d="M10.2 7.2V4.3a1 1 0 0 1 2 0v5.1a4.2 4.2 0 0 1-4.2 4.2H7.1a4 4 0 0 1-3.4-1.9L2.4 9.5a1 1 0 0 1 1.6-1.2l1 1.1V4.8a1 1 0 0 1 1.2-.8" />
    </>
  ),
  magnet: (
    <>
      <path d="M4 3v4.5a4 4 0 0 0 8 0V3" />
      <path d="M3 3h3M10 3h3M4 5.5h2M10 5.5h2" />
    </>
  ),
  undo: (
    <>
      <path d="M5.5 4.2L2.5 7.2l3 3" />
      <path d="M2.8 7.2h6.4a3.8 3.8 0 1 1 0 7.6H7.2" />
    </>
  ),
  redo: (
    <>
      <path d="M10.5 4.2l3 3-3 3" />
      <path d="M13.2 7.2H6.8a3.8 3.8 0 1 0 0 7.6h2" />
    </>
  ),
  check: <path d="M3.2 8.4l3.1 3.1 6.5-6.8" />,
  close: <path d="M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6" />,
  eye: (
    <>
      <path d="M1.8 8s2.3-4.2 6.2-4.2S14.2 8 14.2 8s-2.3 4.2-6.2 4.2S1.8 8 1.8 8z" />
      <circle cx="8" cy="8" r="1.9" />
    </>
  ),
  calendar: (
    <>
      <rect x="2.5" y="3.5" width="11" height="10" rx="1.8" />
      <path d="M5.5 2.2v2.3M10.5 2.2v2.3M2.5 6.8h11" />
    </>
  ),
  clock: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 4.8V8l2.4 1.5" />
    </>
  ),
  repeat: (
    <>
      <path d="M11.5 2.8l2 2-2 2" />
      <path d="M2.8 7.4V6.2a1.4 1.4 0 0 1 1.4-1.4h9.1" />
      <path d="M4.5 13.2l-2-2 2-2" />
      <path d="M13.2 8.6v1.2a1.4 1.4 0 0 1-1.4 1.4H2.7" />
    </>
  ),
  pin: (
    <>
      <path d="M8 13.8s4.2-3.7 4.2-7.1a4.2 4.2 0 1 0-8.4 0c0 3.4 4.2 7.1 4.2 7.1z" />
      <circle cx="8" cy="6.6" r="1.5" />
    </>
  ),
  users: (
    <>
      <circle cx="6.2" cy="5.6" r="2.2" />
      <path d="M2.3 12.8a3.9 3.9 0 0 1 7.8 0" />
      <path d="M10.8 4a2 2 0 0 1 0 3.6M13.8 12.8a3.3 3.3 0 0 0-2.5-3.1" />
    </>
  ),
  notes: <path d="M3 4.2h10M3 8h10M3 11.8h6.5" />,
  copy: (
    <>
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
      <path d="M3.8 10.5H3.2a1.2 1.2 0 0 1-1.2-1.2V3.2A1.2 1.2 0 0 1 3.2 2h6.1a1.2 1.2 0 0 1 1.2 1.2v.6" />
    </>
  ),
  trash: (
    <>
      <path d="M3 4.5h10M6.2 4.5V3.1a.9.9 0 0 1 .9-.9h1.8a.9.9 0 0 1 .9.9v1.4" />
      <path d="M4.3 4.5l.6 8.3a1.2 1.2 0 0 0 1.2 1.1h3.8a1.2 1.2 0 0 0 1.2-1.1l.6-8.3" />
    </>
  ),
  command: (
    <>
      <path d="M5.2 5.2V3.8a1.6 1.6 0 1 0-1.6 1.6h8.8a1.6 1.6 0 1 0-1.6-1.6v8.4a1.6 1.6 0 1 0 1.6-1.6H3.6a1.6 1.6 0 1 0 1.6 1.6V5.2z" />
    </>
  ),
};

export function Icon({ name, size = 14, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {GLYPHS[name]}
    </svg>
  );
}
