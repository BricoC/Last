import React from "react";

interface SnesIconProps {
  className?: string;
}

/**
 * Icona iconica a 4 colori in stile Super Nintendo (SNES / Super Famicom):
 * Blu (X), Verde (Y), Giallo (B), Rosso (A).
 */
export const SnesIcon: React.FC<SnesIconProps> = ({ className = "w-4 h-4 shrink-0" }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
    <rect x="1.5" y="1.5" width="21" height="21" rx="6" fill="#262934" stroke="#64748b" strokeWidth="1" />
    {/* X (Blu) - alto */}
    <circle cx="12" cy="6.6" r="2.75" fill="#2563eb" />
    <circle cx="11.2" cy="5.8" r="0.85" fill="#93c5fd" opacity="0.7" />
    {/* Y (Verde) - sinistra */}
    <circle cx="6.6" cy="12" r="2.75" fill="#16a34a" />
    <circle cx="5.8" cy="11.2" r="0.85" fill="#86efac" opacity="0.7" />
    {/* A (Rosso) - destra */}
    <circle cx="17.4" cy="12" r="2.75" fill="#dc2626" />
    <circle cx="16.6" cy="11.2" r="0.85" fill="#fca5a5" opacity="0.7" />
    {/* B (Giallo) - basso */}
    <circle cx="12" cy="17.4" r="2.75" fill="#eab308" />
    <circle cx="11.2" cy="16.6" r="0.85" fill="#fef08a" opacity="0.75" />
  </svg>
);
