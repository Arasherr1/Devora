// Hand-drawn isometric development stack. The upper plate repeats the app mark.
export function Art() {
  return (
    <svg aria-hidden="true" className="art" viewBox="0 0 640 520" fill="none">
      <defs>
        <linearGradient id="glass" x2=".9" y2=".5">
          <stop stopColor="#D4C7FF" stopOpacity=".4" />
          <stop offset=".55" stopColor="#9375E8" stopOpacity=".18" />
          <stop offset="1" stopColor="#7847EA" stopOpacity=".6" />
        </linearGradient>
        <linearGradient id="edge" x2="1" y2=".3">
          <stop stopColor="#7D5BFB" />
          <stop offset=".3" stopColor="#C9B3FF" />
          <stop offset=".54" stopColor="#FCF9FF" />
          <stop offset="1" stopColor="#8262E8" />
        </linearGradient>
        <linearGradient id="side">
          <stop stopColor="#543599" />
          <stop offset=".03" stopColor="#9264FF" />
          <stop offset=".45" stopColor="#4D337E" />
          <stop offset=".5" stopColor="#B095FF" />
          <stop offset=".6" stopColor="#57329F" />
          <stop offset="1" stopColor="#311877" />
        </linearGradient>
        <radialGradient id="core">
          <stop stopColor="#9861FF" stopOpacity=".9" />
          <stop offset=".55" stopColor="#894CFF" stopOpacity=".34" />
          <stop offset="1" stopColor="#8B5BE6" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="fade">
          <stop offset=".32" stopColor="white" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </radialGradient>
        <mask id="mask">
          <path fill="url(#fade)" d="M0 0h640v520H0z" />
        </mask>
        <pattern id="grid" width="80" height="44" patternUnits="userSpaceOnUse">
          <path
            d="M0 22l40-22 40 22-40 22Z"
            stroke="currentColor"
            opacity=".18"
            strokeWidth=".75"
          />
          <path d="M36 22h8m-4-4v8" stroke="currentColor" opacity=".6" />
        </pattern>
        <path
          id="plate"
          d="M-185-7-14-101Q0-108 14-101L185-7Q198 0 185 7L14 101Q0 108-14 101L-185 7Q-198 0-185-7Z"
        />
        <g id="slab">
          <path
            d="M-191.5 0v11q0 4 6.5 7l171 94q14 7 28 0l171-94q6.5-3 6.5-7V0"
            fill="url(#side)"
            stroke="url(#edge)"
          />
          <use href="#plate" fill="#21173C" />
          <use href="#plate" fill="url(#glass)" stroke="url(#edge)" strokeWidth="2" />
          <use href="#plate" transform="scale(.91)" stroke="url(#edge)" strokeOpacity=".5" />
          {[0, 1, 2, 3].map((i) => (
            <circle key={i} cx={134 + i * 8} cy={38 - i * 4.4} r="1.8" fill="#E9E1FF" />
          ))}
        </g>
        <g id="pin">
          <circle r="9" stroke="#BA9EFF" opacity=".45" />
          <circle r="3.5" fill="#C3B2FF" />
        </g>
      </defs>
      <g mask="url(#mask)">
        <path d="M0 0h640v520H0z" fill="url(#grid)" />
        <path
          d="M320 205 100 84V66L0 11M320 255l250-137V99l90-49M320 280l-250 138v22L0 478M320 310l180 99v18l120 66"
          stroke="#9873FF"
          strokeWidth="2"
        />
      </g>
      <ellipse cx="320" cy="300" rx="300" ry="200" fill="url(#core)" opacity=".44" />
      <g transform="translate(320 348)">
        <use href="#slab" />
        <use href="#plate" transform="scale(.8)" fill="url(#core)" />
      </g>
      <g transform="translate(320 267)">
        <use href="#slab" />
        <use href="#plate" transform="scale(.78)" fill="url(#core)" />
        <use
          href="#plate"
          transform="scale(.55)"
          stroke="url(#edge)"
          strokeWidth="2"
          strokeDasharray="6 8"
        />
      </g>
      <path
        d="M129 182v165M511 182v165M320 275v185M320 77v100"
        stroke="#B6A0FF"
        strokeDasharray="4 6"
        opacity=".72"
      />
      <ellipse cx="320" cy="240" rx="235" ry="135" fill="url(#core)" />
      <g transform="translate(320 173)">
        <use href="#slab" />
        <image
          href="/devora.svg"
          width="44"
          height="44"
          transform="matrix(2.52 -1.39 2.52 1.39 -111 0)"
        />
      </g>
      <use href="#pin" x="100" y="84" />
      <use href="#pin" x="500" y="409" />
      <use href="#pin" x="570" y="118" />
      <use href="#pin" x="103" y="400" />
    </svg>
  )
}
