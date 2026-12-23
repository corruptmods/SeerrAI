import Link from 'next/link';
import React from 'react';

interface BadgeProps {
  badgeType?:
    | 'default'
    | 'primary'
    | 'danger'
    | 'warning'
    | 'success'
    | 'dark'
    | 'light'
    | 'deep';
  /** The size and shape of a Button, for a status in a button's place. */
  asButton?: boolean;
  className?: string;
  href?: string;
  children: React.ReactNode;
}

const Badge = (
  { badgeType = 'default', asButton, className, href, children }: BadgeProps,
  ref?: React.Ref<HTMLElement>
) => {
  const badgeStyle = [
    asButton
      ? 'px-4 py-2 min-w-30 inline-flex items-center justify-center text-sm leading-5 font-medium rounded-md whitespace-nowrap'
      : 'px-2 inline-flex text-xs leading-5 font-semibold rounded-full whitespace-nowrap',
  ];

  if (href) {
    badgeStyle.push('transition cursor-pointer no-underline!');
  } else {
    badgeStyle.push('cursor-default');
  }

  // Theme colours (@theme in globals.css); see Button.
  switch (badgeType) {
    case 'danger':
      badgeStyle.push('bg-danger/fill border-red-500 border text-red-100!');
      if (href) {
        badgeStyle.push('hover:bg-red-500');
      }
      break;
    case 'warning':
      badgeStyle.push(
        'bg-warning/fill border-yellow-500 border text-yellow-100!'
      );
      if (href) {
        badgeStyle.push('hover:bg-yellow-500');
      }
      break;
    case 'success':
      badgeStyle.push(
        'bg-success/fill border border-green-500 text-green-100!'
      );
      if (href) {
        badgeStyle.push('hover:bg-green-500');
      }
      break;
    case 'dark':
      badgeStyle.push('bg-page text-muted!');
      if (href) {
        badgeStyle.push('hover:bg-surface');
      }
      break;
    case 'light':
      badgeStyle.push('bg-surface-raised text-default!');
      if (href) {
        badgeStyle.push('hover:bg-gray-600');
      }
      break;
    case 'deep':
      // The accent's deep shades, as the sidebar's current page. Text stays
      // pale, not the fill's own text, which is dark for a light accent.
      badgeStyle.push(
        'bg-accent-chip/accent-fill border border-accent! bg-linear-to-br/srgb from-indigo-700 to-accent-alt-700 text-on-accent-deep!'
      );
      break;
    default:
      badgeStyle.push(
        'bg-accent-chip/accent-fill border border-accent-chip text-on-accent-chip!'
      );
      if (href) {
        badgeStyle.push('hover:bg-accent-chip');
      }
  }

  if (className) {
    badgeStyle.push(className);
  }

  if (href?.includes('://')) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className={badgeStyle.join(' ')}
        data-seerr="badge"
        ref={ref as React.Ref<HTMLAnchorElement>}
      >
        {children}
      </a>
    );
  } else if (href) {
    return (
      <Link
        href={href}
        className={badgeStyle.join(' ')}
        data-seerr="badge"
        ref={ref as React.Ref<HTMLAnchorElement>}
      >
        {children}
      </Link>
    );
  } else {
    return (
      <span
        className={badgeStyle.join(' ')}
        data-seerr="badge"
        ref={ref as React.Ref<HTMLSpanElement>}
      >
        {children}
      </span>
    );
  }
};

export default React.forwardRef(Badge) as typeof Badge;
