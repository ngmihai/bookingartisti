export function SocialIcon({ kind, className = "size-4 shrink-0" }: { kind: string; className?: string }) {
  switch (kind) {
    case "whatsapp":
      return (
        <svg data-platform={kind}
          viewBox="0 0 24 24"
          className={className}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12 3.5a8.5 8.5 0 0 0-7.3 12.8L3.5 20.5l4.4-1.1A8.5 8.5 0 1 0 12 3.5Z" />
          <path d="M9.4 9.2c.2-.4.5-.4.7-.4h.6c.2 0 .4.1.5.4l.7 1.6c.1.2.1.4 0 .6l-.4.5c-.1.1-.2.3-.1.5.3.6 1.1 1.4 1.8 1.8.2.1.4 0 .5-.1l.6-.6c.2-.2.4-.2.6-.1l1.4.7c.2.1.4.3.4.5 0 .4-.2 1-.6 1.3-.5.4-1.2.5-2 .2a8.2 8.2 0 0 1-4.8-4.7c-.3-.8-.2-1.5.1-2Z" />
        </svg>
      );

    case "telegram":
      return (
        <svg data-platform={kind}
          viewBox="0 0 24 24"
          className={className}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m21 4-3.2 15.2c-.2 1-.9 1.2-1.8.8l-4.9-3.6-2.4 2.3c-.3.3-.5.5-1 .5l.3-5 9.1-8.2c.4-.4-.1-.6-.6-.2L5.3 12.9l-4.8-1.5c-1-.3-1.1-1 .2-1.5L19.6 2.8c.9-.3 1.6.2 1.4 1.2Z" />
        </svg>
      );

    case "email":
      return (
        <svg data-platform={kind}
          viewBox="0 0 24 24"
          className={className}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <rect x="3" y="5" width="18" height="14" rx="2.5" />
          <path d="m4 7 8 6 8-6" />
        </svg>
      );

    case "instagram":
      return (
        <svg data-platform={kind} viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="5" />
          <circle cx="12" cy="12" r="4" />
          <circle cx="17.5" cy="6.5" r="0.8" fill="currentColor" stroke="none" />
        </svg>
      );
    case "tiktok":
      return (
        <svg data-platform={kind} viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M14 4v10.5a3.5 3.5 0 1 1-3-3.46" />
          <path d="M14 4c.6 2.5 2.4 4.2 5 4.5" />
        </svg>
      );
    case "facebook":
      return (
        <svg data-platform={kind} viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M14 8h3V4h-3a4 4 0 0 0-4 4v3H7v4h3v5h4v-5h3l1-4h-4V8Z" />
        </svg>
      );
    case "threads":
      return (
        <svg data-platform={kind} viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M19 12a7 7 0 1 0-2.6 5.4" />
          <path d="M15.5 11.8c0-2.4-1.3-3.6-3.4-3.6-1.9 0-3.2 1.1-3.3 2.7" />
          <path d="M15.5 11.8c0 2.5-1.1 4-3.1 4-1.6 0-2.6-.9-2.6-2.1 0-1.3 1.1-2.1 3-2.1 2.2 0 4.4.8 4.4 2.7 0 1.4-.6 2.4-1.4 3" />
        </svg>
      );
    case "x":
      return (
        <svg data-platform={kind} viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 4l16 16M20 4 4 20" />
        </svg>
      );
    case "youtube":
      return (
        <svg data-platform={kind} viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="2.5" y="5.5" width="19" height="13" rx="4" />
          <path d="m10 9.5 5 2.5-5 2.5v-5Z" fill="currentColor" stroke="none" />
        </svg>
      );
    case "spotify":
      return (
        <svg data-platform={kind} viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M7.5 10c3-1 6.5-.8 9.2.6" />
          <path d="M8.5 13c2.4-.7 5.2-.5 7.4.6" />
          <path d="M9.5 16c1.7-.4 3.6-.3 5.1.4" />
        </svg>
      );
    case "soundcloud":
      return (
        <svg data-platform={kind} viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
          <path d="M1 12h1v4H1zm2-2h1v8H3zm2-1h1v9H5zm2-2h1v11H7zm2-1h1v12H9zm2-.2A6.2 6.2 0 0 1 19 11a3.5 3.5 0 1 1 1 7h-9Z" />
        </svg>
      );
    case "apple_music":
      return (
        <svg data-platform={kind} viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M9 18V6l11-2v12" />
          <circle cx="6.5" cy="18" r="2.5" />
          <circle cx="17.5" cy="16" r="2.5" />
        </svg>
      );
    case "website":
      return (
        <svg data-platform={kind} viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18M12 3a13.5 13.5 0 0 1 0 18M12 3a13.5 13.5 0 0 0 0 18" />
        </svg>
      );
    default:
      return (
        <svg data-platform={kind} viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M10 13a5 5 0 0 0 7.1 0l2.1-2.1a5 5 0 0 0-7.1-7.1L10.8 5" />
          <path d="M14 11a5 5 0 0 0-7.1 0l-2.1 2.1a5 5 0 0 0 7.1 7.1L13.2 19" />
        </svg>
      );
  }
}
