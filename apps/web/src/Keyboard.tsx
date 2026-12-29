import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from 'lucide-react'
import { useState } from 'react'
import { t } from './i18n'
import { IconButton } from './ui'

export type CodingKey = { key: string; ctrl: boolean; alt: boolean }
export function Keyboard({ send, symbols }: { send: (key: CodingKey) => void; symbols: string }) {
  const [ctrl, setCtrl] = useState(false)
  const [alt, setAlt] = useState(false)
  function press(key: string) {
    send({ key, ctrl, alt })
    setCtrl(false)
    setAlt(false)
    navigator.vibrate?.(6)
  }
  const mods = ctrl || alt
  return (
    <div
      className="keyboard"
      aria-label={t.accessory}
      role="group"
      dir="ltr"
      onMouseDown={(e) => e.preventDefault()}
    >
      <button onClick={() => press('Tab')}>{t.tab}</button>
      <button onClick={() => press('Escape')}>{t.escape}</button>
      <button aria-pressed={ctrl} onClick={() => setCtrl(!ctrl)}>
        {t.control}
      </button>
      <button aria-pressed={alt} onClick={() => setAlt(!alt)}>
        {t.alt}
      </button>
      {mods &&
        ['c', 'd', 'a', 'x', 'z', 's', 'l', 'v', 'b', 'f', 'w', 'e', 'r', 'u', 'k', 'p', 'n'].map(
          (key) => (
            <button key={key} onClick={() => press(key)}>
              {key.toUpperCase()}
            </button>
          ),
        )}
      <IconButton icon={ArrowLeft} label={t.left} onClick={() => press('ArrowLeft')} />
      <IconButton icon={ArrowRight} label={t.right} onClick={() => press('ArrowRight')} />
      <IconButton icon={ArrowUp} label={t.up} onClick={() => press('ArrowUp')} />
      <IconButton icon={ArrowDown} label={t.down} onClick={() => press('ArrowDown')} />
      {[...symbols].map((key, i) => (
        <button key={i} onClick={() => press(key)}>
          {key}
        </button>
      ))}
    </div>
  )
}
