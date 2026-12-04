// Quati de docs/marca/quati-mark.svg, em linha (sem arquivo para carregar). Só preto + amarelo + creme.
export function Quati({ size }: { size: number }) {
  return (
    <svg data-layer="quati" viewBox="0 0 64 64" width={size} height={size} aria-hidden="true">
      <path fill="none" stroke="#111111" strokeWidth={7.5} strokeLinecap="butt" strokeDasharray="5.5 3.5" d="M20 50C7 47 3 32 9 13" />
      <circle cx={9.3} cy={11.5} r={3.75} fill="#111111" />
      <circle cx={23.5} cy={27} r={4.6} fill="#111111" />
      <circle cx={34} cy={25} r={4.2} fill="#111111" />
      <ellipse cx={30} cy={39} rx={14} ry={12.5} fill="#111111" />
      <path fill="#111111" d="M38 30.5C47 32 54 34.5 59.5 37.2c2 1 2 3.6 0 4.6C54 44.5 47 47 38 48.5z" />
      <circle cx={60} cy={39.4} r={3.3} fill="#111111" />
      <path fill="#FFD400" d="M28.5 31.2c3-1.6 7.5-1.4 10.5 .8-3 .6-7.2 .6-10.5-.8z" />
      <path fill="#FFD400" d="M29 40.6c3.4 1.8 8 1.8 11-.2-2.2 2.6-8 3-11 .2z" />
      <circle cx={34.2} cy={35.6} r={2.5} fill="#FFF8E1" />
      <circle cx={34.8} cy={35.6} r={1.5} fill="#111111" />
    </svg>
  );
}
