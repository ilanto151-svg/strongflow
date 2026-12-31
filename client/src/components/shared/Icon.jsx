// One small line-icon set for the app's own buttons and tabs, so they look the same
// on every phone (emoji are drawn differently by iPhone, Android and Windows).
// Icons inherit the text colour; size in px.
const PATHS = {
  today:    <><circle cx="12" cy="12" r="9" /><path d="M8 12.5l2.5 2.5L16 9.5" /></>,
  calendar: <><rect x="3.5" y="5" width="17" height="15.5" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>,
  progress: <><path d="M4 19.5h16" /><path d="M7 16v-4M12 16V8M17 16v-7" /></>,
  plan:     <><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4V2.8h6V4M8.5 10h7M8.5 14h7M8.5 18h4" /></>,
  users:    <><circle cx="9" cy="8.5" r="3.2" /><path d="M3 19.5c.6-3.4 3-5.2 6-5.2s5.4 1.8 6 5.2" /><path d="M15.5 5.6a3 3 0 010 5.8M17.5 14.6c1.8.6 3 2.2 3.4 4.9" /></>,
  reports:  <><path d="M5 20V10M10 20V4M15 20v-7M20 20V8" /></>,
  insights: <><path d="M3.5 17l5.5-5.5 4 4 7.5-7.5" /><path d="M15 8h5.5v5.5" /></>,
  copy:     <><rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2" /><path d="M15.5 8.5V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7.5a2 2 0 002 2h2.5" /></>,
  send:     <><path d="M20.5 3.5L10 14" /><path d="M20.5 3.5l-6.5 17-4-6.5-6.5-4z" /></>,
  edit:     <><path d="M4 20h4L19.5 8.5a2.1 2.1 0 00-4-4L4 16z" /><path d="M13.5 6.5l4 4" /></>,
  trash:    <><path d="M4 6.5h16M9.5 6.5V4h5v2.5M6.5 6.5l1 13.5h9l1-13.5M10 10.5v6M14 10.5v6" /></>,
  medical:  <><rect x="3.5" y="5" width="17" height="15.5" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4M12 12.5v5M9.5 15h5" /></>,
  menu:     <><path d="M4 7h16M4 12h16M4 17h16" /></>,
  power:    <><path d="M12 3.5v8" /><path d="M7 6.5a7 7 0 1010 0" /></>,
  chevronDown: <><path d="M6 9.5l6 6 6-6" /></>,
  chevronLeft: <><path d="M14.5 6l-6 6 6 6" /></>,
  chevronRight: <><path d="M9.5 6l6 6-6 6" /></>,
  sound:    <><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" /><path d="M16 9a4 4 0 010 6M18.5 6.5a7.5 7.5 0 010 11" /></>,
  soundOff: <><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" /><path d="M16.5 9.5l5 5M21.5 9.5l-5 5" /></>,
  sun:      <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" /></>,
  close:    <><path d="M6 6l12 12M18 6L6 18" /></>,
  wifiOff:  <><path d="M2.5 8.5a14 14 0 0119 0M5.5 12a9.5 9.5 0 0113 0M8.5 15.5a5 5 0 017 0M12 19h.01M3 3l18 18" /></>,
  download: <><path d="M12 4v11M7 10.5l5 5 5-5M5 20h14" /></>,
  bolt:     <><path d="M13 3L5 13.5h6L10 21l8-10.5h-6z" /></>,
  bell:     <><path d="M6 16.5V11a6 6 0 0112 0v5.5l1.5 1.5h-15z" /><path d="M10 20.5a2 2 0 004 0" /></>,
  bellOff:  <><path d="M6 16.5V11a6 6 0 0112 0v5.5l1.5 1.5h-15z" /><path d="M10 20.5a2 2 0 004 0M4 4l16 16" /></>,
  checkSquare: <><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M8.5 12.2l2.4 2.4 4.6-5" /></>,
  pill:     <><rect x="3" y="9" width="18" height="6" rx="3" transform="rotate(-45 12 12)" /><path d="M9.5 9.5l5 5" /></>,
  scan:     <><path d="M4 8V5.5A1.5 1.5 0 015.5 4H8M16 4h2.5A1.5 1.5 0 0120 5.5V8M20 16v2.5a1.5 1.5 0 01-1.5 1.5H16M8 20H5.5A1.5 1.5 0 014 18.5V16" /><circle cx="12" cy="12" r="3.5" /></>,
  stethoscope: <><path d="M5.5 3.5v5a4 4 0 008 0v-5" /><path d="M9.5 12.5v2.5a5 5 0 0010 0v-2" /><circle cx="19.5" cy="11" r="2" /></>,
  syringe:  <><path d="M17.5 3l3.5 3.5M19.25 4.75L15.5 8.5M14 5l5 5M16.5 7.5l-9 9-3-3 9-9M4.5 16.5L2.5 18.5M8 12l1.5 1.5M10.5 9.5L12 11" /></>,
  flask:    <><path d="M9 3.5h6M10 3.5v6L4.8 18.2a1.5 1.5 0 001.3 2.3h11.8a1.5 1.5 0 001.3-2.3L14 9.5v-6" /><path d="M7.5 15h9" /></>,
  note:     <><path d="M5 4h10l4 4v12H5z" /><path d="M15 4v4h4M8.5 12h7M8.5 16h5" /></>,
  ribbon:   <><path d="M12 3.5a3.5 3.5 0 00-3.5 3.5c0 2.6 3.5 6.5 3.5 6.5s3.5-3.9 3.5-6.5A3.5 3.5 0 0012 3.5z" /><path d="M10 11.5l-3.5 8 2.8-.8 1.4 2.3 2.3-6.5M14 11.5l3.5 8-2.8-.8-1.4 2.3-2.3-6.5" /></>,
  alert:    <><path d="M12 3.5L2.5 20h19z" /><path d="M12 10v4.5M12 17.5v.01" /></>,
  target:   <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="4.5" /><circle cx="12" cy="12" r="0.8" /></>,
  thumbUp:  <><path d="M7.5 10.5v9.5h-3v-9.5zM7.5 10.5L11 3.5a2 2 0 012.5 2V9h5a2 2 0 012 2.3l-1.2 6.5a2 2 0 01-2 1.7H7.5" /></>,
  thumbDown: <g transform="rotate(180 12 12)"><path d="M7.5 10.5v9.5h-3v-9.5zM7.5 10.5L11 3.5a2 2 0 012.5 2V9h5a2 2 0 012 2.3l-1.2 6.5a2 2 0 01-2 1.7H7.5" /></g>,
  check:    <><path d="M5 12.5l4.5 4.5L19 7.5" /></>,
  key:      <><circle cx="8" cy="15" r="4" /><path d="M11 12l9-9M17 6l2.5 2.5M14.5 8.5l2 2" /></>,
  user:     <><circle cx="12" cy="8.5" r="3.7" /><path d="M5 20c.8-4 3.5-6 7-6s6.2 2 7 6" /></>,
  chat:     <><path d="M4.5 5.5h15v10h-9l-4.5 4v-4h-1.5z" /></>,
  arrowLeft: <><path d="M19 12H5M11 6l-6 6 6 6" /></>,
  pause:    <><path d="M9 5.5v13M15 5.5v13" /></>,
  play:     <><path d="M8 5l11 7-11 7z" /></>,
  plus:     <><path d="M12 5v14M5 12h14" /></>,
  minus:    <><path d="M5 12h14" /></>,
  pin:      <><path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0113 0c0 5-6.5 11-6.5 11z" /><circle cx="12" cy="10" r="2.3" /></>,
  phone:    <><rect x="7" y="3" width="10" height="18" rx="2" /><path d="M11 17.5h2" /></>,
  balance:  <><circle cx="12" cy="4.5" r="2" /><path d="M4 10h16M12 7v7.5M12 14.5l-3.5 6.5M12 14.5l2.5 2.5" /></>,
  stretch:  <><circle cx="8.5" cy="4.5" r="2" /><path d="M8.5 7.5v6.5l-3 6.5M8.5 9.5l8.5-5M8.5 14l6 2.5 3 4" /></>,
  library:  <><rect x="3.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.5" /></>,
  search:   <><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></>,
  image:    <><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><circle cx="9" cy="10" r="1.8" /><path d="M20.5 16l-5-5-8.5 8.5" /></>,
  dumbbell: <><path d="M6.5 7.5v9M17.5 7.5v9M3.5 10v4M20.5 10v4M6.5 12h11" /></>,
  activity: <><path d="M3 12h4l2.5-6 5 12 2.5-6h4" /></>,
  sparkle:  <><path d="M12 3.5l2 6.5 6.5 2-6.5 2-2 6.5-2-6.5-6.5-2 6.5-2z" /></>,
  siren:    <><path d="M6.5 18v-5.5a5.5 5.5 0 0111 0V18M4.5 18h15v2.5h-15zM12 2.5v2M4 6l1.4 1.4M20 6l-1.4 1.4" /></>,
};

// For drawing an icon inside an SVG chart
export const ICON_PATHS = PATHS;

export default function Icon({ name, size = 18, style, title }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden={title ? undefined : 'true'} role={title ? 'img' : undefined}
      style={{ flexShrink: 0, verticalAlign: 'middle', ...style }}>
      {title && <title>{title}</title>}
      {PATHS[name]}
    </svg>
  );
}
