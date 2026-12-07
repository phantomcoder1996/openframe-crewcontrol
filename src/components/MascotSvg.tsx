import React from 'react';
import type { AgentId } from '../types';

interface MascotSvgProps {
  agentId: AgentId;
  active?: boolean;
  size?: number;
}

export const MascotSvg: React.FC<MascotSvgProps> = ({ agentId, active = false, size = 76 }) => {
  const accent = active ? '#FFD700' : '#E1D9EC';
  const stroke = '#1E1E1E';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={active ? 'mascot-working' : 'mascot-idle'}
    >
      {/* Ground shadow */}
      <ellipse cx="50" cy="91" rx="22" ry="4" fill="#E1D9EC" opacity="0.7" />

      {/* Stick legs */}
      <path d="M43 72 L40 88 M57 72 L60 88" stroke={stroke} strokeWidth="2.8" strokeLinecap="round" />

      {/* Tunic / torso */}
      <path
        d="M36 51 C36 47 64 47 64 51 L67 73 C67 75 33 75 33 73 Z"
        fill="#2D2D30"
        stroke={stroke}
        strokeWidth="2.5"
        strokeLinejoin="round"
      />

      {/* Collar / accent badge */}
      <path d="M44 50 L50 56 L56 50" stroke={accent} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />

      {/* Head */}
      <circle cx="50" cy="31" r="15" fill="#FFFFFF" stroke={stroke} strokeWidth="2.8" />

      {/* Cute eyes */}
      {active ? (
        <>
          <path d="M42 30 Q44.5 27 47 30" stroke={stroke} strokeWidth="2.2" strokeLinecap="round" />
          <path d="M53 30 Q55.5 27 58 30" stroke={stroke} strokeWidth="2.2" strokeLinecap="round" />
        </>
      ) : (
        <>
          <circle cx="44.5" cy="30" r="2" fill={stroke} />
          <circle cx="55.5" cy="30" r="2" fill={stroke} />
        </>
      )}
      {/* Smile */}
      <path d="M46 36 Q50 39.5 54 36" stroke={stroke} strokeWidth="2" strokeLinecap="round" />

      {/* Left arm */}
      <path d="M36 54 Q26 60 28 67" stroke={stroke} strokeWidth="2.6" strokeLinecap="round" />
      {/* Right arm */}
      <path d="M64 54 Q74 58 76 52" stroke={stroke} strokeWidth="2.6" strokeLinecap="round" />

      {/* Agent-specific headwear & signature prop */}
      {agentId === 'production_supervisor' && (
        <>
          {/* Director Cap */}
          <path d="M35 24 C37 14 63 14 65 24 Z" fill="#2D2D30" stroke={stroke} strokeWidth="2.2" />
          <path d="M62 24 L72 25" stroke={stroke} strokeWidth="2.6" strokeLinecap="round" />
          {/* Clapperboard */}
          <rect x="66" y="42" width="22" height="17" rx="2" fill="#FFFFFF" stroke={stroke} strokeWidth="2.2" />
          <path d="M66 47 L88 47" stroke={stroke} strokeWidth="2" />
          <path d="M66 42 L86 36 L88 41 L68 47 Z" fill={accent} stroke={stroke} strokeWidth="2" />
        </>
      )}

      {agentId === 'showrunner' && (
        <>
          {/* Spark / Idea Lightbulb */}
          <circle cx="50" cy="10" r="4.5" fill="#FFD700" stroke={stroke} strokeWidth="1.8" />
          <path d="M50 14.5 L50 17" stroke={stroke} strokeWidth="1.8" />
          {/* Storybook */}
          <path d="M65 46 L76 43 L76 59 L65 62 Z" fill="#FFFFFF" stroke={stroke} strokeWidth="2.2" />
          <path d="M76 43 L87 46 L87 62 L76 59 Z" fill={accent} stroke={stroke} strokeWidth="2.2" />
        </>
      )}

      {agentId === 'screenwriter' && (
        <>
          {/* Round glasses */}
          <circle cx="44.5" cy="30" r="4.8" stroke={stroke} strokeWidth="1.8" />
          <circle cx="55.5" cy="30" r="4.8" stroke={stroke} strokeWidth="1.8" />
          <path d="M49.3 30 L50.7 30" stroke={stroke} strokeWidth="1.8" />
          {/* Typewriter */}
          <rect x="65" y="49" width="24" height="14" rx="2.5" fill={accent} stroke={stroke} strokeWidth="2.2" />
          <rect x="70" y="41" width="14" height="8" fill="#FFFFFF" stroke={stroke} strokeWidth="2" />
          <path d="M73 45 L81 45" stroke={stroke} strokeWidth="1.6" />
        </>
      )}

      {agentId === 'art_director' && (
        <>
          {/* Lilac Beret */}
          <path d="M35 22 C37 12 61 11 66 21 Z" fill="#E1D9EC" stroke={stroke} strokeWidth="2.2" />
          <path d="M50 14 L52 10" stroke={stroke} strokeWidth="2.2" strokeLinecap="round" />
          {/* Palette */}
          <ellipse cx="77" cy="52" rx="11" ry="8.5" fill="#FFFFFF" stroke={stroke} strokeWidth="2.2" />
          <circle cx="73" cy="50" r="2.2" fill="#FFD700" />
          <circle cx="79" cy="48" r="2.2" fill="#E1D9EC" />
          <circle cx="81" cy="54" r="2.2" fill="#2D2D30" />
        </>
      )}

      {agentId === 'voice_director' && (
        <>
          {/* Studio Mic */}
          <rect x="73" y="38" width="10" height="16" rx="5" fill={accent} stroke={stroke} strokeWidth="2.2" />
          <path d="M78 54 L78 63 M73 63 L83 63" stroke={stroke} strokeWidth="2.2" strokeLinecap="round" />
          <path d="M87 42 Q91 46 87 50" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" />
        </>
      )}

      {agentId === 'cinematographer' && (
        <>
          {/* Backwards Cap */}
          <path d="M36 22 C38 13 62 13 64 22 Z" fill={accent} stroke={stroke} strokeWidth="2.2" />
          <path d="M29 22 L37 22" stroke={stroke} strokeWidth="2.6" strokeLinecap="round" />
          {/* Cinema Camera */}
          <rect x="65" y="45" width="20" height="14" rx="2.5" fill="#2D2D30" stroke={stroke} strokeWidth="2.2" />
          <polygon points="85,48 93,44 93,59 85,55" fill={accent} stroke={stroke} strokeWidth="2" />
          <circle cx="71" cy="41" r="4" fill="#FFFFFF" stroke={stroke} strokeWidth="2" />
          <circle cx="79" cy="41" r="4" fill="#FFFFFF" stroke={stroke} strokeWidth="2" />
        </>
      )}

      {agentId === 'keyframe_artist' && (
        <>
          {/* Paintbrush */}
          <path d="M70 59 L86 38" stroke="#2D2D30" strokeWidth="3.2" strokeLinecap="round" />
          <path d="M85 39 C88 34 92 35 90 40 C88 43 85 41 85 39 Z" fill="#FFD700" stroke={stroke} strokeWidth="1.8" />
          {/* Mini Frame */}
          <rect x="17" y="55" width="16" height="13" rx="2" fill="#FFFFFF" stroke={stroke} strokeWidth="2" />
          <path d="M20 65 L24 60 L28 64 L31 61" stroke={stroke} strokeWidth="1.6" strokeLinecap="round" />
        </>
      )}

      {agentId === 'sound_designer' && (
        <>
          {/* Over-ear Gold Headphones */}
          <path d="M34 31 C34 14 66 14 66 31" stroke={stroke} strokeWidth="3" strokeLinecap="round" />
          <rect x="30" y="25" width="6" height="12" rx="3" fill="#FFD700" stroke={stroke} strokeWidth="2" />
          <rect x="64" y="25" width="6" height="12" rx="3" fill="#FFD700" stroke={stroke} strokeWidth="2" />
          {/* Equalizer badge */}
          <rect x="67" y="47" width="20" height="14" rx="2.5" fill="#FFFFFF" stroke={stroke} strokeWidth="2" />
          <path d="M72 57 L72 51 M77 57 L77 49 M82 57 L82 53" stroke={stroke} strokeWidth="2.2" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
};
