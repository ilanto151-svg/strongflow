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
  bolt:     <><path d="M13 3L5 13.5h6L10 21l8-10.5h-6z" /></>,
  bell:     <><path d="M6 16.5V11a6 6 0 0112 0v5.5l1.5 1.5h-15z" /><path d="M10 20.5a2 2 0 004 0" /></>,
  bellOff:  <><path d="M6 16.5V11a6 6 0 0112 0v5.5l1.5 1.5h-15z" /><path d="M10 20.5a2 2 0 004 0M4 4l16 16" /></>,
  checkSquare: <><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M8.5 12.2l2.4 2.4 4.6-5" /></>,
  pill:     <><rect x="3" y="9" width="18" height="6" rx="3" transform="rotate(-45 12 12)" /><path d="M9.5 9.5l5 5" /></>,
};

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
