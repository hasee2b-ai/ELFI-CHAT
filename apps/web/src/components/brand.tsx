export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <span className="brand" aria-label="ELFI CHAT">
      <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
        <path d="M4 5h24M4 16h17M4 27h24M4 5v22" />
        <path className="brand-mark-accent" d="M23 16h5" />
      </svg>
      {!compact && (
        <span className="brand-name">
          ELFI <strong>CHAT</strong>
        </span>
      )}
    </span>
  );
}
