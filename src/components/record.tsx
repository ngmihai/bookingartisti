export function SoundMark({ className }: { className: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 36 36" className={className} fill="none"
      stroke="currentColor" strokeWidth="4.6" strokeLinecap="round">
      <path d="M3 16v5m7.5-12v18M18 4v28m7.5-21v14M33 15v6" />
    </svg>
  );
}

export function Record({ brand }: { brand: string }) {
  return (
    <div className="record" aria-hidden="true">
      <div className="vinyl" />
      <div className="sleeve">
        <svg viewBox="0 0 400 400" className="size-full">
          <defs>
            <filter id="paper-grain">
              <feTurbulence type="fractalNoise" baseFrequency=".82" numOctaves="3" stitchTiles="stitch" />
              <feColorMatrix type="saturate" values="0" />
            </filter>
          </defs>
          <g fill="none" stroke="#fff5dc" strokeWidth="3.3"
            transform="translate(0 36) scale(1 .82) rotate(-19 200 200)">
            {Array.from({ length: 36 }, (_, i) => {
              const phase = i / 35;
              const x = 8 + 384 * phase;
              const y = 200 + 50 * Math.sin(phase * Math.PI * 2);
              return (
                <ellipse key={i} cx={x} cy={y} rx="55" ry="100"
                  transform={`rotate(${45 * Math.sin(phase * Math.PI * 2)} ${x} ${y})`} />
              );
            })}
          </g>
          <g fill="currentColor">
            <text x="22" y="375" fontSize="18" fontWeight="800" letterSpacing="-1">{brand}</text>
            <text x="378" y="37" textAnchor="end" fontSize="11" fontFamily="monospace" fontWeight="bold">BA—001</text>
            <path d="M306 355h2v22h-2zm4 0h1v22h-1zm4 0h4v22h-4zm6 0h2v22h-2zm5 0h1v22h-1zm3 0h3v22h-3zm6 0h1v22h-1zm4 0h5v22h-5zm8 0h2v22h-2zm4 0h1v22h-1zm3 0h4v22h-4zm6 0h1v22h-1zm4 0h2v22h-2zm4 0h4v22h-4zm6 0h1v22h-1zm3 0h2v22h-2z" />
          </g>
          <rect width="100%" height="100%" filter="url(#paper-grain)" opacity=".34" />
        </svg>
        <SoundMark className="absolute top-[5%] left-[5.5%] w-[7.5%]" />
      </div>
    </div>
  );
}
