import React, { useEffect, useRef, useState } from 'react';
import { Check, CheckCircle2, Circle, Loader2, SkipForward, XCircle } from 'lucide-react';
import { TestCaseStatus } from '../../types';

interface TestStatusIconProps {
  status: TestCaseStatus;
  sizeClass?: string;
  variant?: 'circle' | 'check';
  className?: string;
}

export function TestStatusIcon({
  status,
  sizeClass = 'w-3.5 h-3.5',
  variant = 'circle',
  className = '',
}: TestStatusIconProps) {
  const prevStatusRef = useRef<TestCaseStatus | null>(null);
  const [transitionId, setTransitionId] = useState(0);

  useEffect(() => {
    const prev = prevStatusRef.current;
    if (prev !== null && prev !== status && (status === 'passed' || status === 'failed')) {
      setTransitionId((n) => n + 1);
    }
    prevStatusRef.current = status;
  }, [status]);

  return (
    <span className={`relative inline-flex items-center justify-center shrink-0 ${className}`}>
      {status === 'running' && (
        <span
          aria-hidden="true"
          className="absolute inset-0 rounded-full border border-[#3B82F6]/75 bg-[#3B82F6]/15 pointer-events-none animate-test-running-halo"
        />
      )}

      {status === 'passed' && (
        <span
          aria-hidden="true"
          className="absolute inset-0 rounded-full border border-emerald-400/45 bg-emerald-400/15 pointer-events-none animate-test-passed-halo"
        />
      )}

      {(status === 'passed' || status === 'failed') && transitionId > 0 && (
        <span
          key={`${status}-burst-${transitionId}`}
          aria-hidden="true"
          className={`absolute inset-0 rounded-full pointer-events-none animate-test-status-burst ${
            status === 'passed'
              ? 'border border-emerald-400/80 bg-emerald-400/20'
              : 'border border-red-400/85 bg-red-500/20'
          }`}
        />
      )}

      {status === 'running' ? (
        <Loader2
          className={`${sizeClass} text-[#3B82F6] relative z-10 animate-test-status-spin`}
        />
      ) : status === 'passed' ? (
        <span className="inline-flex relative z-10 animate-test-passed-breath">
          {variant === 'check' ? (
            <Check className={`${sizeClass} text-emerald-400`} />
          ) : (
            <CheckCircle2 className={`${sizeClass} text-emerald-400`} />
          )}
        </span>
      ) : status === 'failed' ? (
        <XCircle className={`${sizeClass} text-red-400 relative z-10`} />
      ) : status === 'skipped' ? (
        <SkipForward className={`${sizeClass} text-amber-400 relative z-10`} />
      ) : (
        <Circle className={`${sizeClass} text-[#475569] relative z-10`} />
      )}
    </span>
  );
}
