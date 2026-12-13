import React from 'react';

interface AnimatedCollapseProps {
  open: boolean;
  children: React.ReactNode;
  className?: string;
}

export function AnimatedCollapse({ open, children, className = '' }: AnimatedCollapseProps) {
  return (
    <div
      aria-hidden={!open}
      className={`grid transition-[grid-template-rows,opacity] duration-[180ms] ease-[cubic-bezier(0.16,1,0.3,1)] ${
        open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0 pointer-events-none'
      } ${className}`}
    >
      <div className="overflow-hidden min-h-0">{children}</div>
    </div>
  );
}
