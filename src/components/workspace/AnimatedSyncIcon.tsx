import React from 'react';
import { MotionConfig, motion } from 'motion/react';
import { RefreshCw } from 'lucide-react';

interface AnimatedSyncIconProps {
  spinning?: boolean;
  className?: string;
}

export function AnimatedSyncIcon({
  spinning = false,
  className = 'w-3.5 h-3.5',
}: AnimatedSyncIconProps) {
  return (
    <MotionConfig reducedMotion="user">
      <motion.span
        aria-hidden="true"
        className="inline-flex items-center justify-center shrink-0 will-change-transform"
        animate={spinning ? { rotate: 360 } : { rotate: 0 }}
        transition={
          spinning
            ? {
                repeat: Infinity,
                duration: 1.0,
                ease: 'linear',
              }
            : { duration: 0.2, ease: 'easeOut' }
        }
      >
        <RefreshCw className={className} />
      </motion.span>
    </MotionConfig>
  );
}
