import React from 'react';

interface RobotAvatarProps {
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  accent?: 'violet' | 'amber' | 'cyan' | 'emerald';
  pulse?: boolean;
  className?: string;
}

export const RobotAvatar: React.FC<RobotAvatarProps> = ({
  size = 'md',
  accent = 'amber',
  pulse = false,
  className = '',
}) => {
  const sizeClass =
    size === 'xs' ? 'w-6 h-6' :
    size === 'sm' ? 'w-8 h-8' :
    size === 'lg' ? 'w-20 h-20' :
    size === 'xl' ? 'w-28 h-28 sm:w-32 sm:h-32' :
    'w-10 h-10';

  const glowClass =
    accent === 'violet' ? 'from-violet-600/30 via-indigo-600/10 to-transparent' :
    accent === 'cyan' ? 'from-cyan-500/35 via-teal-500/15 to-transparent' :
    accent === 'emerald' ? 'from-emerald-500/35 via-teal-500/15 to-transparent' :
    'from-orange-600/35 via-amber-600/15 to-transparent';

  const strokeColor =
    accent === 'violet' ? '#8B5CF6' :
    accent === 'cyan' ? '#06B6D4' :
    accent === 'emerald' ? '#10B981' :
    '#F97316';

  const eyeColor =
    accent === 'violet' ? '#06B6D4' :
    accent === 'cyan' ? '#38BDF8' :
    accent === 'emerald' ? '#34D399' :
    '#F97316';

  return (
    <div className={`relative flex items-center justify-center ${className}`}>
      {/* Background Radial Glow Halo */}
      <div
        className={`absolute inset-0 -m-4 rounded-full bg-gradient-radial ${glowClass} blur-xl pointer-events-none ${
          pulse ? 'animate-pulse' : ''
        }`}
      />

      {/* Robot SVG Avatar */}
      <div
        className={`relative ${sizeClass} rounded-full bg-[#111318] border border-[#262935] p-1 flex items-center justify-center shadow-2xl overflow-hidden`}
        style={{
          boxShadow: `0 0 24px -4px ${strokeColor}40`,
        }}
      >
        <svg
          viewBox="0 0 100 100"
          className="w-full h-full"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          {/* Top Antenna */}
          <rect x="47" y="10" width="6" height="12" rx="3" fill={strokeColor} />
          <circle cx="50" cy="8" r="4.5" fill="#06B6D4" />

          {/* Ears / Side Nodes */}
          <rect x="18" y="44" width="6" height="18" rx="3" fill={strokeColor} />
          <rect x="76" y="44" width="6" height="18" rx="3" fill={strokeColor} />

          {/* Head Shape */}
          <rect
            x="24"
            y="22"
            width="52"
            height="46"
            rx="14"
            fill="#151821"
            stroke={strokeColor}
            strokeWidth="3.5"
          />

          {/* Visor Area */}
          <rect
            x="30"
            y="30"
            width="40"
            height="18"
            rx="8"
            fill="#090A0E"
            stroke="#262935"
            strokeWidth="1.5"
          />

          {/* Cheerful Glowing Eyes */}
          <circle cx="40" cy="39" r="4" fill={eyeColor} />
          <circle cx="60" cy="39" r="4" fill={eyeColor} />
          <circle cx="41.5" cy="37.5" r="1.5" fill="#FFFFFF" />
          <circle cx="61.5" cy="37.5" r="1.5" fill="#FFFFFF" />

          {/* Smiling Mouth */}
          <path
            d="M 42 54 Q 50 61 58 54"
            stroke={strokeColor}
            strokeWidth="3"
            strokeLinecap="round"
            fill="none"
          />

          {/* Neck */}
          <rect x="44" y="69" width="12" height="7" rx="2" fill="#262935" />

          {/* Base Shoulders */}
          <path
            d="M 32 76 Q 50 72 68 76 L 76 88 Q 50 90 24 88 Z"
            fill={strokeColor}
            opacity="0.9"
          />
        </svg>
      </div>
    </div>
  );
};
