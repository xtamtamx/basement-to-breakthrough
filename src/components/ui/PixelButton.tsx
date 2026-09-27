import React from 'react';
import { motion, HTMLMotionProps } from 'framer-motion';
import { haptics } from '@utils/mobile';

interface PixelButtonProps extends Omit<HTMLMotionProps<"button">, 'children'> {
  variant?: 'primary' | 'secondary' | 'success' | 'danger' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  fullWidth?: boolean;
  loading?: boolean;
  icon?: React.ReactNode;
  iconPosition?: 'left' | 'right';
  children: React.ReactNode;
}

// Face fill per variant. The pixel frame is drawn from it as box-shadow rings on
// the button itself (below), so the face always shows the true token.
const FILL = {
  primary: 'var(--snes-magenta)',
  secondary: 'var(--snes-bg-3)',
  success: 'var(--snes-green)',
  danger: 'var(--snes-red)',
} as const;

// 2px darker-fill ring + 2px black ring outside the bevel. These used to be two
// z-index:-1 divs, but `.menu-buttons > *` transforms make each button a stacking
// context, so the brightness(0.7) div painted OVER the face (every CTA 30% dark).
const frameRings = (fill: string) =>
  `0 0 0 2px color-mix(in srgb, ${fill} 70%, #000), 0 0 0 4px #000`;
const BEVEL = 'inset -2px -2px 0px 0px rgba(0,0,0,0.45), inset 2px 2px 0px 0px rgba(255,255,255,0.4)';
const BEVEL_PRESSED = 'inset 2px 2px 0px 0px rgba(0,0,0,0.5), inset -2px -2px 0px 0px rgba(255,255,255,0.3)';
const ON_ACCENT = 'var(--skin-on-accent, #f7efe0)';

const styles = {
  button: {
    position: 'relative' as const,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '8px',
    fontWeight: 400,
    letterSpacing: '0',
    textTransform: 'uppercase' as const,
    border: 'none',
    cursor: 'pointer',
    transition: 'none',
    imageRendering: 'pixelated' as const,
    lineHeight: 1.5,
  },
  sizes: {
    sm: {
      padding: '9px 12px',
      fontSize: '11px',
      minHeight: '44px',
    },
    md: {
      padding: '11px 16px',
      fontSize: '11px',
      minHeight: '44px',
    },
    lg: {
      padding: '15px 22px',
      fontSize: '13px',
      minHeight: '50px',
    },
  },
  variants: {
    primary: {
      background: FILL.primary,
      color: ON_ACCENT,
      boxShadow: `${BEVEL}, ${frameRings(FILL.primary)}`,
    },
    secondary: {
      background: FILL.secondary,
      color: 'var(--snes-ink)',
      boxShadow: `${BEVEL}, ${frameRings(FILL.secondary)}`,
    },
    success: {
      background: FILL.success,
      color: ON_ACCENT,
      boxShadow: `${BEVEL}, ${frameRings(FILL.success)}`,
    },
    danger: {
      background: FILL.danger,
      color: ON_ACCENT,
      boxShadow: `${BEVEL}, ${frameRings(FILL.danger)}`,
    },
    // Tertiary: no face, just a dim outline + label, so it never outshines the
    // filled CTAs. The title stage is dark in EVERY skin (paper skins' ink-dim
    // is a dark ink that vanishes there), so both read off the on-accent cream.
    ghost: {
      background: 'transparent',
      color: ON_ACCENT,
      // Inset ring, not a border, so it stays the same height as the filled keys.
      boxShadow: `inset 0 0 0 2px color-mix(in srgb, ${ON_ACCENT} 55%, transparent)`,
    },
  },
  disabled: {
    opacity: 0.5,
    cursor: 'not-allowed',
  },
  loading: {
    color: 'transparent',
  },
  full: {
    width: '100%',
  },
  spinner: {
    position: 'absolute' as const,
    width: '16px',
    height: '16px',
    border: '2px solid rgba(255, 255, 255, 0.3)',
    borderTopColor: 'white',
    borderRadius: '0',
  },
  icon: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: '1.2em',
    imageRendering: 'pixelated' as const,
  },
  text: {
    position: 'relative' as const,
    zIndex: 1,
  },
};

export const PixelButton: React.FC<PixelButtonProps> = ({ 
  variant = 'primary',
  size = 'md',
  fullWidth = false,
  loading = false,
  icon,
  iconPosition = 'left',
  children,
  onClick,
  disabled,
  style,
  className,
  ...motionProps
}) => {
  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!disabled && !loading) {
      haptics.light();
      onClick?.(e);
    }
  };

  const buttonStyle = {
    ...styles.button,
    ...styles.sizes[size],
    ...styles.variants[variant],
    ...(disabled && styles.disabled),
    ...(loading && styles.loading),
    ...(fullWidth && styles.full),
    ...style,
  };

  const hoverStyle = variant === 'primary' ? { background: 'var(--snes-magenta)' } :
                    variant === 'secondary' ? { background: 'var(--snes-line)', color: 'var(--snes-cyan)' } :
                    variant === 'success' ? { background: 'var(--snes-green)' } :
                    variant === 'danger' ? { background: 'var(--snes-red)' } :
                    variant === 'ghost' ? { background: 'var(--snes-bg-3)', color: 'var(--snes-cyan)' } :
                    {};

  // Pressed bevel — keeps the frame rings, or the frame vanished on every press.
  const activeStyle = variant !== 'ghost' ? {
    boxShadow: `${BEVEL_PRESSED}, ${frameRings(FILL[variant])}`,
  } : {};

  return (
    <motion.button
      className={['snes-pixel', className].filter(Boolean).join(' ')}
      style={buttonStyle}
      onClick={handleClick}
      disabled={disabled || loading}
      whileHover={!disabled && !loading ? { ...hoverStyle, scale: 1.05 } : undefined}
      whileTap={!disabled && !loading ? { ...activeStyle, scale: 0.95 } : undefined}
      transition={{ type: "spring", stiffness: 400, damping: 30 }}
      {...motionProps}
    >
      {loading && (
        <motion.div 
          style={styles.spinner}
          animate={{ rotate: 360 }}
          transition={{ duration: 1, repeat: Infinity, ease: "linear" }}
        />
      )}
      
      {icon && iconPosition === 'left' && !loading && (
        <span style={styles.icon}>{icon}</span>
      )}
      
      <span style={styles.text}>{children}</span>
      
      {icon && iconPosition === 'right' && !loading && (
        <span style={styles.icon}>{icon}</span>
      )}
    </motion.button>
  );
};