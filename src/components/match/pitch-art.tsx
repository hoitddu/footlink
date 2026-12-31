// A half-pitch diagram with a short passing pattern. Decorative only.
export function PitchArt() {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 300 220" preserveAspectRatio="xMaxYMid slice" fill="none"
      className="pointer-events-none absolute -right-[4%] top-1/2 h-[125%] w-auto max-w-[76%] -translate-y-1/2 rotate-[-17deg] [mask-image:linear-gradient(to_right,transparent_8%,#000_94%)]">
      <g stroke="#9db8ff" strokeWidth="1.6" opacity=".35">
        <path d="M-35 8H266V212H-35zM100 8V212M266 49H214V171H266M266 80H248V140H266M266 97H275V123H266" />
        <path d="M214 88a29 29 0 0 0 0 44M256 8a10 10 0 0 0 10 10M256 212a10 10 0 0 1 10-10" />
        <circle cx="100" cy="110" r="29" />
        <circle cx="100" cy="110" r="2" fill="#9db8ff" />
        <circle cx="233" cy="110" r="2" fill="#9db8ff" />
      </g>
      <g stroke="#c4fa35" strokeWidth="2" opacity=".74">
        <path d="M102 148Q128 170 159 160L173 83Q202 72 226 99" strokeDasharray="5 6" />
        <path d="m216 98 11 2-1-11" />
        <circle cx="159" cy="160" r="5" fill="#c4fa35" />
        <circle cx="173" cy="83" r="5" fill="#101828" />
      </g>
    </svg>
  );
}
