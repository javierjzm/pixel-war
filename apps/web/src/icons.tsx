import type { ReactNode } from "react";

const Icon = ({ children }: { children: ReactNode }) => (
  <svg className="icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

export const GlobeIcon = () => (
  <Icon><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c5 5 5 13 0 18M12 3c-5 5-5 13 0 18" /></Icon>
);
export const FullscreenIcon = () => <Icon><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" /></Icon>;
export const ShareIcon = () => <Icon><path d="M12 15V3M8 7l4-4 4 4M5 12v8h14v-8" /></Icon>;
export const CheckIcon = () => <Icon><path d="m5 12 5 5 9-10" /></Icon>;
export const SearchIcon = () => <Icon><circle cx="11" cy="11" r="7" /><path d="m16.5 16.5 4 4" /></Icon>;
export const PlayIcon = () => <Icon><path d="M7 5v14l11-7z" /></Icon>;
export const CartIcon = () => <Icon><path d="M3 4h2.5l2.2 11h10l2-8H6.3" /><circle cx="9" cy="19" r="1" /><circle cx="16.5" cy="19" r="1" /></Icon>;
export const TrophyIcon = () => <Icon><path d="M7 4h10v6a5 5 0 0 1-10 0zM7 6H4c0 3 1 5 3 5M17 6h3c0 3-1 5-3 5M12 15v5M8 20h8" /></Icon>;
export const ClockIcon = () => <Icon><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></Icon>;
export const CloseIcon = () => <Icon><path d="M6 6l12 12M18 6 6 18" /></Icon>;
export const BrushIcon = () => <Icon><path d="m14 7 5-4 2 2-4 5M14 7l3 3-6 5-2-2zM9 13c-4 0-3 5-6 6 4 2 9 1 8-4" /></Icon>;
export const BackIcon = () => <Icon><path d="M20 12H4M10 6l-6 6 6 6" /></Icon>;
export const PixelsIcon = () => (
  <svg width="19" height="19" viewBox="0 0 36 36" fill="currentColor" aria-hidden="true">
    <path d="M4 4h8v8H4zM14 4h8v8h-8zM4 14h8v8H4zM4 24h8v8H4z" /><path opacity=".55" d="M24 4h8v8h-8zM14 14h8v8h-8z" />
  </svg>
);
