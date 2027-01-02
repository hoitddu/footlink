export function Wordmark({ inverse = false }: { inverse?: boolean }) {
  return (
    <span className="fl-wordmark" data-inverse={inverse}>
      <span className="sr-only">FOOTLINK</span>
    </span>
  );
}
