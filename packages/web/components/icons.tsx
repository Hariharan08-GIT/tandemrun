// Tiny inline icons (stroke = currentColor) so nothing needs an icon font or a network request.
const base = { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: false } as const;
export const IconFolder = () => <svg {...base}><path d="M1.75 4.5a1 1 0 0 1 1-1h3l1.5 1.75h6a1 1 0 0 1 1 1v5.75a1 1 0 0 1-1 1H2.75a1 1 0 0 1-1-1V4.5Z" /></svg>;
export const IconCheck = () => <svg {...base}><path d="m3 8.5 3.2 3.2L13 4.8" /></svg>;
export const IconChevron = ({ className }: { className?: string }) => <svg {...base} className={className}><path d="m6 3.5 4.5 4.5L6 12.5" /></svg>;
export const IconArrowLeft = () => <svg {...base}><path d="M13 8H3m4.5-4.5L3 8l4.5 4.5" /></svg>;
export const IconAlert = () => <svg {...base}><path d="M8 5v3.5M8 11h.01" /><path d="M7.1 2.6 1.6 12a1 1 0 0 0 .9 1.5h11a1 1 0 0 0 .9-1.5L8.9 2.6a1 1 0 0 0-1.8 0Z" /></svg>;
export const IconDot = () => <svg {...base} width={8} height={8} viewBox="0 0 8 8" fill="currentColor" stroke="none"><circle cx="4" cy="4" r="3" /></svg>;
