export function Wordmark({ inverse = false }: { inverse?: boolean }) {
  return (
    <span className="fl-wordmark" data-inverse={inverse}>
      <svg viewBox="0 0 42 32" width="36" height="28" fill="currentColor" aria-hidden>
        <path d="M11 2H41L35.5 9.5H17L15.5 13.5H29L23.5 21H12.5L9 30H0Z"/>
        <circle cx="31" cy="25" r="5.5"/>
      </svg>
      <span>FOOTLINK</span>
    </span>
  );
}
