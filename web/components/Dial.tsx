// Time-lock dial logo (brief §9). fractionLeft drives the live arc;
// cancelled turns the ring dashed amber.
export function Dial({ size = 40, fractionLeft = 0.75, cancelled = false, animate = false, inner = true }: {
  size?: number; fractionLeft?: number; cancelled?: boolean; animate?: boolean; inner?: boolean;
}) {
  const f = Math.max(0, Math.min(1, fractionLeft));
  const arc = cancelled ? undefined : `${389.6 * f} 389.6`;
  const dotAngle = 360 * f;
  return (
    <svg width={size} height={size} viewBox="0 0 160 160" role="img" aria-label="Vaultline time-lock dial"
      className={animate ? 'dial-animated' : undefined}>
      <circle cx="80" cy="80" r="62" fill="none" stroke="#F4F2EC" strokeOpacity=".14" strokeWidth="7" />
      <circle className="vl-arc" cx="80" cy="80" r="62" fill="none"
        stroke={cancelled ? '#FDBA74' : '#5EEAD4'} strokeWidth="7" strokeLinecap="round"
        strokeDasharray={cancelled ? '14 12' : arc} transform="rotate(-90 80 80)" />
      {inner && <circle cx="80" cy="80" r="42" fill="none" stroke="#F4F2EC" strokeWidth="5" />}
      {inner && <circle cx="80" cy="74" r="9" fill={cancelled ? '#FDBA74' : '#5EEAD4'} />}
      {inner && <path d="M75.5 79H84.5L87.5 97H72.5Z" fill={cancelled ? '#FDBA74' : '#5EEAD4'} />}
      {!cancelled && (
        <g className="vl-dot" transform={`rotate(${dotAngle} 80 80)`}>
          <circle cx="80" cy="18" r="6.5" fill="#5EEAD4" />
        </g>
      )}
    </svg>
  );
}
export function Wordmark({ size = 22 }: { size?: number }) {
  return (
    <span className="wordmark" style={{ fontSize: size }}>
      <Dial size={size + 8} fractionLeft={0.75} animate />
      <span>Vault<span className="mint">line</span></span>
    </span>
  );
}
